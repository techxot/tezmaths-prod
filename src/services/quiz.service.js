const { db } = require("../config/firebase");
const questionBank = require("./questionBank.service");

// Quiz Cache Service: manages in-memory and Firebase-backed level quiz caching.

const quizCache = new Map(); // in-memory: level → { data, timestamp }
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

// ─── Firebase persistent cache helpers ───────────────────────────────────────

async function loadFromFirebaseCache(level) {
  try {
    const snap = await db.ref(`_cache/quizzes/${level}`).once("value");
    if (!snap.exists()) return null;
    const entry = snap.val();
    if (!entry || !Array.isArray(entry.data) || entry.data.length === 0) return null;
    if (Date.now() - entry.timestamp >= CACHE_TTL_MS) return null; // expired
    return entry;
  } catch {
    return null;
  }
}

async function saveToFirebaseCache(level, data, timestamp) {
  try {
    await db.ref(`_cache/quizzes/${level}`).set({ data, timestamp });
  } catch (err) {
    console.warn(`[quiz.service] Firebase cache write failed for level ${level}:`, err.message);
  }
}

async function deleteFromFirebaseCache(level) {
  try {
    await db.ref(`_cache/quizzes/${level}`).remove();
  } catch (_) {}
}

// ─── Public API ───────────────────────────────────────────────────────────────

// Fetches quizzes for a specific level from memory, Firebase cache, or source.
async function getQuizzesByLevel(level) {
  // A sheet shared across levels replaces the level's own quizzes.
  const shared = await questionBank.getBankQuizzesForLevel(level);
  if (shared) return shared;

  const now = Date.now();
  const cached = quizCache.get(level);
  if (cached && now - cached.timestamp < CACHE_TTL_MS) {
    return cached.data;
  }

  // L2: Firebase cache node — survives Railway deploys
  const fbCached = await loadFromFirebaseCache(level);
  if (fbCached) {
    quizCache.set(level, fbCached);
    return fbCached.data;
  }

  // L3: Real Firebase data — only on first ever request or after invalidation
  const snapshot = await db.ref(`quizzes/${level}`).once("value");

  if (!snapshot.exists()) {
    const empty = { data: [], timestamp: now };
    quizCache.set(level, empty);
    return [];
  }

  const quizzes = [];
  snapshot.forEach((child) => {
    quizzes.push({ id: child.key, level, ...child.val() });
  });

  quizCache.set(level, { data: quizzes, timestamp: now });
  await saveToFirebaseCache(level, quizzes, now);

  return quizzes;
}

// Invalidate cache for a specific level (called when admin updates quizzes).
async function invalidateLevel(level) {
  questionBank.clearCache();
  quizCache.delete(level);
  await deleteFromFirebaseCache(level);
}

// Invalidate all quiz cache (called when admin does bulk operations).
async function invalidateAll() {
  questionBank.clearCache();
  quizCache.clear();
  try {
    await db.ref("_cache/quizzes").remove();
  } catch (_) {}
}

// Fetches lightweight random questions across levels 1-10 for battles.
async function getBattleQuestions(count = 25) {
  const pool = [];
  const seen = new Set(); // levels sharing a sheet return the same questions
  for (let lvl = 1; lvl <= 10; lvl++) {
    const quizzes = await getQuizzesByLevel(lvl);
    if (Array.isArray(quizzes)) {
      for (const qz of quizzes) {
        if (Array.isArray(qz.questions)) {
          for (const q of qz.questions) {
            const questionText = q.questionText || q.question;
            const correctAnswer = q.correctAnswer !== undefined ? String(q.correctAnswer) : "";
            const key = String(questionText).replace(/\s+/g, "").toLowerCase();
            if (questionText && correctAnswer && !seen.has(key)) {
              seen.add(key);
              pool.push({
                question: questionText,
                questionText: questionText,
                correctAnswer: correctAnswer,
                options: q.options || [],
                timeLimit: 15,
                points: 4,
                explanation: q.explanation || "",
                level: lvl,
              });
            }
          }
        }
      }
    }
  }

  // Shuffle pool (Fisher-Yates)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  return pool.slice(0, count);
}

// Get cache stats for monitoring.
function getCacheStats() {
  const stats = { cachedLevels: quizCache.size, levels: {} };
  for (const [level, entry] of quizCache) {
    stats.levels[level] = {
      quizCount: entry.data.length,
      ageMinutes: Math.round((Date.now() - entry.timestamp) / 60000),
      sizeKB: Math.round(JSON.stringify(entry.data).length / 1024),
    };
  }
  return stats;
}

module.exports = { getQuizzesByLevel, getBattleQuestions, invalidateLevel, invalidateAll, getCacheStats };
