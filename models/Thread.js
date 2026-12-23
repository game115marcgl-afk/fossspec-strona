"use strict";
const mongoose = require("mongoose");

const threadSchema = new mongoose.Schema(
    {
        title: {
            type: String,
            required: [true, "Tytuł wątku jest wymagany."],
            trim: true,
            minlength: [3, "Tytuł musi mieć minimum 3 znaki."],
            maxlength: [150, "Tytuł nie może przekraczać 150 znaków."]
        },
        content: {
            type: String,
            required: [true, "Treść wątku jest wymagana."],
            trim: true,
            minlength: [5, "Treść musi mieć minimum 5 znaków."],
            maxlength: [20000, "Treść nie może przekraczać 20000 znaków."]
        },
        author: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true,
            index: true
        },
        category: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Category",
            required: true,
            index: true
        },
        viewCount: { type: Number, default: 0 },
        replyCount: { type: Number, default: 0 },
        lastReplyAt: { type: Date, default: Date.now },
        isPinned: { type: Boolean, default: false },
        isLocked: { type: Boolean, default: false }
    },
    { timestamps: true }
);

// Indeksy optymalizujące sortowanie listy wątków (błyskawiczny odczyt z bazy)
threadSchema.index({ isPinned: -1, lastReplyAt: -1 });
threadSchema.index({ category: 1, isPinned: -1, lastReplyAt: -1 });

module.exports = mongoose.model("Thread", threadSchema);
