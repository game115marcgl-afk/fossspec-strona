"use strict";
const ActivityLog = require("../models/ActivityLog");

/**
 * Zapisuje akcję użytkownika w logu aktywności. Nigdy nie rzuca wyjątku.
 *
 * actor (opcjonalnie): { id, username } - dla akcji bez sesji, np. nieudane
 * logowanie na istniejące konto. Domyślnie bierzemy użytkownika z sesji.
 */
const logActivity = async (req, action, description = "", metadata = {}, actor = null) => {
    try {
        const who = actor || req.session?.user;
        if (!who?.id) return; // Nie loguj anonimowych

        const ip = req.ip || req.socket?.remoteAddress;
        const userAgent = (req.get("User-Agent") || "Unknown").slice(0, 300);

        await ActivityLog.create({
            userId: who.id,
            username: who.username,
            action,
            description: String(description).slice(0, 300),
            metadata: {
                ipAddress: ip,
                userAgent,
                ...metadata
            }
        });
    } catch (err) {
        console.error("Błąd logowania aktywności:", err.message);
        // Nie przerywamy żądania jeśli logowanie nie zadziała
    }
};

/**
 * Middleware do automatycznego logowania przy każdym żądaniu (opcjonalnie)
 */
const autoLogger = async (req, res, next) => {
    // Loguj tylko zalogowanych użytkowników
    if (req.session?.user?.id) {
        // Możesz tutaj dodać logowanie specyficznych akcji
        // Na razie pomijamy, żeby nie zaśmiecać bazy
    }
    next();
};

module.exports = { logActivity, autoLogger };
