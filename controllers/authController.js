"use strict";
const { sendVerificationEmail } = require("../utils/mailer");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const AppError = require("../utils/AppError");
const asyncHandler = require("../utils/asyncHandler");
const { ensureString } = require("../utils/sanitizeInput");
const { logActivity } = require("../middleware/activityLogger");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_FORM_TIME_MS = 2500;
const SESSION_COOKIE_NAME = "fossspec.sid"; // musi być zgodne z "name" w app.js

// Hash-atrapa: bcrypt.compare wykonujemy ZAWSZE, także gdy nick nie istnieje,
// żeby czas odpowiedzi nie zdradzał, czy dany nick jest w bazie.
const DUMMY_HASH = bcrypt.hashSync("fossspec-dummy-password", 12);

// Zapis logu nie może przerwać logowania ani wywrócić procesu
// (callbacki sesji są async i nie są łapane przez asyncHandler).
async function safeLog(req, type, details, metadata, actor) {
    try {
        await logActivity(req, type, details, metadata, actor);
    } catch (err) {
        console.error("Nie udało się zapisać logu aktywności:", err.message);
    }
}

const register = asyncHandler(async (req, res, next) => {
    // Express 5: req.body bywa undefined, gdy nie przyszło żadne body
    const body = req.body ?? {};

    // === ZABEZPIECZENIA PRZED BOTAMI ===

    // 1. Honeypot: wypełnione ukryte pole "website" = automat
    if (body.website) {
        return res.status(201).json({ success: true, message: "Konto utworzone!" });
    }

    // 2. Time-trap. Preferujemy formElapsed (czas liczony w przeglądarce, więc odporny
    // na różnicę zegarów klient/serwer). Stary formLoadTime zostaje jako zapas.
    // Wartość nienumeryczna jest odrzucana (wcześniej NaN omijał test).
    const elapsed = Number.isFinite(Number(body.formElapsed))
        ? Number(body.formElapsed)
        : Date.now() - Number(body.formLoadTime);

    if (!Number.isFinite(elapsed) || elapsed < MIN_FORM_TIME_MS) {
        return next(new AppError("Zbyt szybkie przesłanie formularza. Spróbuj ponownie.", 400));
    }

    // 3. Zgoda wiekowa sprawdzana po stronie serwera
    if (body.ageConsent !== true) {
        return next(new AppError("Musisz potwierdzić wymagania wiekowe regulaminu.", 400));
    }

    // ===================================

    const username = ensureString(body.username);
    const email = ensureString(body.email)?.toLowerCase();
    const password = ensureString(body.password);

    if (!username || !email || !password) {
        return next(new AppError("Wypełnij wszystkie pola!", 400));
    }
    if (username.length < 3 || username.length > 30) {
        return next(new AppError("Nick musi mieć od 3 do 30 znaków.", 400));
    }
    if (!EMAIL_REGEX.test(email)) {
        return next(new AppError("Nieprawidłowy adres e-mail.", 400));
    }
    if (password.length < 8) {
        return next(new AppError("Hasło musi mieć minimum 8 znaków.", 400));
    }

    const existingUser = await User.findOne({ $or: [{ username }, { email }] });
    if (existingUser) {
        return next(new AppError("Użytkownik o takim nicku lub emailu już istnieje!", 400));
    }

    const hashedPassword = await bcrypt.hash(password, 12);

    const user = await User.create({
        username,
        email,
        password: hashedPassword,
        role: "user",
        isVerified: true
    });

    req.session.user = { id: user._id, username: user.username, role: user.role };

    req.session.save(async (err) => {
        if (err) return next(err);
        await safeLog(req, "login_success", "Zarejestrowano i zalogowano");
        res.json({ success: true, message: "Konto utworzone!", user: req.session.user });
    });
});

const login = asyncHandler(async (req, res, next) => {
    const body = req.body ?? {};
    const username = ensureString(body.username);
    const password = ensureString(body.password);

    if (!username || !password) {
        return next(new AppError("Podaj login i hasło.", 400));
    }

    const user = await User.findOne({ username }).select("+password");

    // Porównanie zawsze wykonane (patrz DUMMY_HASH)
    const passwordOk = await bcrypt.compare(password, user ? user.password : DUMMY_HASH);

    if (!user || !passwordOk) {
        // Log tylko dla istniejących kont (ActivityLog wymaga userId). Bez await,
        // żeby czas odpowiedzi nie zdradzał, czy nick istnieje. Opis jest stały,
        // bo w polu nicku ktoś mógł wpisać hasło.
        if (user) {
            safeLog(req, "login_failed", "Nieudana próba logowania", {}, {
                id: user._id,
                username: user.username
            });
        }
        return next(new AppError("Błędny login lub hasło!", 401));
    }

    // Nowy identyfikator sesji po zalogowaniu (ochrona przed session fixation)
    req.session.regenerate((regenErr) => {
        if (regenErr) return next(regenErr);

        req.session.user = { id: user._id, username: user.username, role: user.role };

        req.session.save(async (saveErr) => {
            if (saveErr) return next(saveErr);
            await safeLog(req, "login_success", "Zalogowano pomyślnie");
            res.json({ success: true, message: "Zalogowano!", user: req.session.user });
        });
    });
});

const me = (req, res) => {
    if (req.session?.user) return res.json({ loggedIn: true, user: req.session.user });
    res.json({ loggedIn: false });
};

const logout = async (req, res, next) => {
    try {
        if (req.session?.user?.id) {
            await safeLog(req, "logout", "Wylogowano");
        }

        req.session.destroy((err) => {
            if (err) return next(err);
            res.clearCookie(SESSION_COOKIE_NAME);
            res.json({ success: true });
        });
    } catch (err) {
        next(err);
    }
};

module.exports = { register, login, me, logout };
