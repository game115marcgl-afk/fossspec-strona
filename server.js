"use strict";
require("dotenv").config();
const mongoose = require("mongoose");
const app = require("./app");
const connectDB = require("./config/db");

const PORT = process.env.PORT || 3000;

connectDB()
    .then(() => {
        const server = app.listen(PORT, "0.0.0.0", () => {
            console.log(`🟢 FossSpec Forum uruchomione na porcie ${PORT}`);
        });

        const shutdown = async (signal) => {
            console.log(`\n[!] Otrzymano sygnał ${signal}. Bezpieczne zamykanie serwera...`);
            server.close(async () => {
                await mongoose.connection.close(false);
                console.log("🟢 Połączenia bazy danych i serwera zamknięte pomyślnie.");
                process.exit(0);
            });
        };

        process.on("SIGINT", () => shutdown("SIGINT"));
        process.on("SIGTERM", () => shutdown("SIGTERM"));
    })
    .catch((err) => {
        console.error("[!] Krytyczny błąd podczas startu:", err);
        process.exit(1);
    });
