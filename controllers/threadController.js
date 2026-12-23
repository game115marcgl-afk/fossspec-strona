"use strict";
const Thread = require("../models/Thread");
const Reply = require("../models/Reply");
const User = require("../models/User");
const Category = require("../models/Category");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ensureString } = require("../utils/sanitizeInput");
const { logActivity } = require("../middleware/activityLogger");

// Limity zgodne z modelem Thread.js / Reply.js
const LIMITS = { titleMin: 5, titleMax: 150, contentMin: 10, contentMax: 10000, replyMax: 5000 };

function lengthError(value, min, max, label) {
    return value.length < min || value.length > max
        ? `${label} musi mieć od ${min} do ${max} znaków.`
        : null;
}

// Zmniejsza licznik o n, ale nigdy poniżej zera (starsze dane mogły mieć
// licznik 0 mimo istniejących wpisów, a zwykłe $inc: -1 dałoby wartość ujemną).
async function decrementClamped(Model, id, field, n = 1) {
    if (!id || n <= 0) return;
    await Model.updateOne(
        { _id: id, [field]: { $gte: n } },
        { $inc: { [field]: -n } },
        { timestamps: false }
    );
    await Model.updateOne(
        { _id: id, [field]: { $lt: n } },
        { $set: { [field]: 0 } },
        { timestamps: false }
    );
}

const getThreads = asyncHandler(async (req, res) => {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    // .select("-content") i .lean() dramatycznie obniżają zużycie RAM-u i przyspieszają transfer
    const threads = await Thread.find()
        .select("-content")
        .populate("author", "username avatarUrl role")
        .populate("category", "name slug")
        .sort({ isPinned: -1, lastReplyAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();

    res.json(threads);
});

const getThreadById = asyncHandler(async (req, res, next) => {
    // Atomowa inkrementacja wyświetleń
    const thread = await Thread.findByIdAndUpdate(
        req.params.id,
        { $inc: { viewCount: 1 } },
        { new: true }
    )
        .populate("author", "username avatarUrl role")
        .populate("category", "name slug")
        .lean();

    if (!thread) return next(new AppError("Nie znaleziono wątku", 404));

    const replies = await Reply.find({ threadId: thread._id })
        .populate("author", "username avatarUrl role")
        .sort({ createdAt: 1 })
        .lean();

    res.json({ thread, replies });
});

const createThread = asyncHandler(async (req, res, next) => {
    const body = req.body ?? {};
    const title = ensureString(body.title);
    const category = ensureString(body.category);
    const content = ensureString(body.content);

    if (!title || !category || !content) {
        return next(new AppError("Wypełnij wszystkie pola wątku.", 400));
    }

    const lenErr =
        lengthError(title, LIMITS.titleMin, LIMITS.titleMax, "Tytuł") ||
        lengthError(content, LIMITS.contentMin, LIMITS.contentMax, "Treść");
    if (lenErr) return next(new AppError(lenErr, 400));

    // Kategoria musi istnieć (błędny format id daje 400 z errorHandlera)
    if (!(await Category.exists({ _id: category }))) {
        return next(new AppError("Wybrana kategoria nie istnieje.", 400));
    }

    const thread = await Thread.create({
        title,
        category,
        content,
        author: req.session.user.id
    });

    // Równoległa aktualizacja statystyk użytkownika i kategorii
    await Promise.all([
        User.findByIdAndUpdate(req.session.user.id, { $inc: { "stats.threadCount": 1 } }),
        Category.findByIdAndUpdate(category, { $inc: { threadCount: 1 } }),
        logActivity(req, "post_created", `Utworzono wątek: ${title}`, { threadId: thread._id })
    ]);

    res.status(201).json({ success: true, thread });
});

const createReply = asyncHandler(async (req, res, next) => {
    const content = ensureString((req.body ?? {}).content);
    if (!content) return next(new AppError("Treść odpowiedzi nie może być pusta.", 400));

    const lenErr = lengthError(content, 1, LIMITS.replyMax, "Treść odpowiedzi");
    if (lenErr) return next(new AppError(lenErr, 400));

    const thread = await Thread.findById(req.params.id);
    if (!thread) return next(new AppError("Nie znaleziono wątku", 404));
    if (thread.isLocked) return next(new AppError("Wątek jest zablokowany do odpowiedzi.", 403));

    const reply = await Reply.create({
        threadId: thread._id,
        author: req.session.user.id,
        content
    });

    // Atomowa aktualizacja bez podatności na race conditions
    await Promise.all([
        Thread.findByIdAndUpdate(thread._id, {
            $inc: { replyCount: 1 },
            $set: { lastReplyAt: new Date() }
        }),
        User.findByIdAndUpdate(req.session.user.id, { $inc: { "stats.replyCount": 1 } }),
        logActivity(req, "reply_created", `Odpowiedź w wątku ID: ${thread._id}`, { threadId: thread._id })
    ]);

    res.status(201).json({ success: true, reply });
});

const deleteThread = asyncHandler(async (req, res, next) => {
    const thread = await Thread.findById(req.params.id);
    if (!thread) return next(new AppError("Nie znaleziono wątku", 404));

    const isOwner = String(thread.author) === String(req.session.user.id);
    const isAdmin = req.session.user.role === "admin";

    if (!isOwner && !isAdmin) {
        return next(new AppError("Brak uprawnień do usunięcia wątku!", 403));
    }

    const threadId = thread._id;

    // Ile odpowiedzi w tym wątku napisał każdy użytkownik (do korekty ich liczników)
    const replyAuthors = await Reply.aggregate([
        { $match: { threadId } },
        { $group: { _id: "$author", n: { $sum: 1 } } }
    ]);

    await Promise.all([
        Thread.findByIdAndDelete(threadId),
        Reply.deleteMany({ threadId })
    ]);

    await decrementClamped(Category, thread.category, "threadCount");
    await decrementClamped(User, thread.author, "stats.threadCount");
    for (const a of replyAuthors) {
        await decrementClamped(User, a._id, "stats.replyCount", a.n);
    }

    await logActivity(req, "post_deleted", `Usunięto wątek: ${thread.title}`, { threadId });

    res.json({ success: true, message: "Wątek został pomyślnie usunięty." });
});

module.exports = { getThreads, getThreadById, createThread, createReply, deleteThread };
