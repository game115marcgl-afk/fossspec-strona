"use strict";
const express = require("express");
const session = require("express-session");
const MongoStore = require("connect-mongo");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const mongoose = require("mongoose");

const authRoutes = require("./routes/authRoutes");
const threadRoutes = require("./routes/threadRoutes");
const adminRoutes = require("./routes/adminRoutes");
const categoryRoutes = require("./routes/categoryRoutes");
const { notFound, errorHandler } = require("./middleware/errorHandler");
const sanitizeBody = require("./middleware/sanitize");

const app = express();

app.set("trust proxy", 1);

app.use(
    helmet({
        contentSecurityPolicy: {
            useDefaults: true,
            directives: {
                "default-src": ["'self'"],
                "script-src": ["'self'", "'unsafe-inline'"],
                "connect-src": ["'self'"],
                "img-src": ["'self'", "data:", "https:"],
                "style-src": ["'self'", "https:", "'unsafe-inline'"],
                "font-src": ["'self'", "https:"]
            }
        }
    })
);

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(sanitizeBody);

if (!process.env.SESSION_SECRET || !process.env.MONGO_URI) {
    throw new Error("Brak SESSION_SECRET lub MONGO_URI w środowisku!");
}

// Ponowne użycie aktywnego klienta Mongoose zamiast otwierania nowej puli połączeń
app.use(
    session({
        name: "fossspec.sid",
        store: MongoStore.create({
            clientPromise: mongoose.connection.asPromise().then((conn) => conn.getClient()),
            collectionName: "sessions",
            ttl: 60 * 60 * 24 * 7,
            autoRemove: "native"
        }),
        secret: process.env.SESSION_SECRET,
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: {
            secure: process.env.NODE_ENV === "production",
            httpOnly: true,
            sameSite: "lax",
            maxAge: 1000 * 60 * 60 * 24 * 7
        }
    })
);

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: { success: false, message: "Zbyt wiele prób. Odczekaj 15 minut." }
});
app.use("/api/register", authLimiter);
app.use("/api/login", authLimiter);

// Serwowanie plików statycznych z cache
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h" }));

// Trasy API
app.use("/api/categories", categoryRoutes);
app.use("/api/threads", threadRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api", authRoutes);

// Obsługa nieznanych tras API (404)
app.use("/api", notFound);

// Podpięcie globalnego Error Handlera
app.use(errorHandler);

module.exports = app;
