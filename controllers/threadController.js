"use strict";
const Thread = require("../models/Thread");
const Reply = require("../models/Reply");
const User = require("../models/User");
const Category = require("../models/Category");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ensureString } = require("../utils/sanitizeInput");
const { logActivity } = require("../middleware/activityLogger");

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
