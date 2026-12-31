const express = require("express");
const cors = require("cors");
const cron = require("node-cron");
const { config } = require("dotenv");
config();

const compression = require("compression");
const { verifyAdmin } = require("./middlewares/firebaseAuth.middleware");

const app = express();

// ─── CRITICAL: Webhook route needs raw body — must be BEFORE express.json() ──
app.use("/api/payments/webhook", express.raw({ type: "application/json" }));

// ─── Standard middleware ──────────────────────────────────────────────────────
app.use(compression());
app.use(cors({ origin: "*" }));
// Question sheets exceed the default 100KB JSON limit; admins only, so the check runs before parsing.
app.use("/api/quizzes/banks", verifyAdmin, express.json({ limit: "5mb" }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ─── TezMaths routes ──────────────────────────────────────────────────────────
const paymentsRouter = require("./routes/payments.routes");
const notificationsRouter = require("./routes/notifications.routes");
const migrationRouter = require("./routes/migration.routes");
const leaderboardRouter = require("./routes/leaderboard.routes");
const adminRouter = require("./routes/admin.routes");
const questionBanksRouter = require("./routes/questionBanks.routes");
const quizzesRouter = require("./routes/quizzes.routes");
const contentRouter = require("./routes/content.routes");

app.use("/api/payments", paymentsRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/migrate", migrationRouter);
app.use("/api/leaderboard", leaderboardRouter);
app.use("/api/admin", adminRouter);
app.use("/api/quizzes/banks", questionBanksRouter);
app.use("/api/quizzes", quizzesRouter);
app.use("/api/content", contentRouter);

// ─── Health check ─────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => res.json({ status: "ok", timestamp: new Date().toISOString() }));

// ─── Global error handler — ALWAYS returns JSON, never HTML ──────────────────
app.use((err, req, res, _next) => {
    console.error("Unhandled error:", err.message);
    res.status(500).json({ error: { message: err.message || "Internal server error" } });
});

// Scheduled notifications cron (every 2.5 hours).
const { processScheduledNotifications } = require("./services/notifications.service");
cron.schedule("0 6,8,10,12,14,16,18,20,22,0 * * *", async () => {
    try { await processScheduledNotifications(); }
    catch (e) { console.error("Cron error:", e.message); }
}, { timezone: "Asia/Kolkata" });

// Database cleanup cron (every 6 hours).
const { runCleanup } = require("./services/cleanup.service");
cron.schedule("0 */6 * * *", async () => {
    try { await runCleanup(); }
    catch (e) { console.error("Cleanup cron error:", e.message); }
}, { timezone: "Asia/Kolkata" });

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

module.exports = app;
