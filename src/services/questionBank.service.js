const { admin, db } = require("../config/firebase");

// Question Bank Service: one uploaded sheet shared by a range of quiz levels.
//
//   /quizBanks/{bankId}          → sheet details (no questions, so listing stays small)
//   /quizBankQuestions/{bankId}  → the questions, stored once
//   /quizLevelBanks/{level}      → bankId used by that level
//
// A linked level serves its bank; any other level keeps using /quizzes/{level}.
// Only the backend reads or writes these nodes, so no database rules are needed.

const MAX_LEVEL = 100;
const MAX_QUESTIONS = 5000;
const DEFAULT_MAX_DISPLAY = 20;
const DEFAULT_TIME_LIMIT = 30;
const LINKS_TTL_MS = 10 * 60 * 1000;

class BankError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

// ─── Caches ───────────────────────────────────────────────────────────────────

let linksCache = null; // { links, timestamp }
const bankCache = new Map(); // bankId → { maxDisplayQuestions, questions }
let cacheVersion = 0; // stops a slow read from caching data older than the last write

function clearCache() {
  cacheVersion++;
  linksCache = null;
  bankCache.clear();
}

// ─── Reads ────────────────────────────────────────────────────────────────────

// Returns { level: bankId }. Firebase returns sequential numeric keys as an array
// with empty slots, so empty values are dropped.
async function readLinks() {
  const snap = await db.ref("quizLevelBanks").once("value");
  const links = {};
  for (const [level, bankId] of Object.entries(snap.val() || {})) {
    if (bankId) links[level] = bankId;
  }
  return links;
}

async function getLinks() {
  if (linksCache && Date.now() - linksCache.timestamp < LINKS_TTL_MS) return linksCache.links;
  const version = cacheVersion;
  const links = await readLinks();
  if (version === cacheVersion) linksCache = { links, timestamp: Date.now() };
  return links;
}

async function getBank(bankId) {
  if (bankCache.has(bankId)) return bankCache.get(bankId);
  const version = cacheVersion;
  const [metaSnap, questionsSnap] = await Promise.all([
    db.ref(`quizBanks/${bankId}`).once("value"),
    db.ref(`quizBankQuestions/${bankId}`).once("value"),
  ]);
  if (!metaSnap.exists() || !questionsSnap.exists()) return null;
  const bank = {
    maxDisplayQuestions: metaSnap.val().maxDisplayQuestions,
    questions: Object.values(questionsSnap.val()),
  };
  if (version === cacheVersion) bankCache.set(bankId, bank);
  return bank;
}

// Returns the level's shared sheet in the same shape as /quizzes/{level},
// or null when the level is not linked to one.
async function getBankQuizzesForLevel(level) {
  const bankId = (await getLinks())[level];
  if (!bankId) return null;
  const bank = await getBank(bankId);
  return bank ? [{ id: bankId, level, ...bank }] : null;
}

async function listBanks() {
  const [banksSnap, links] = await Promise.all([db.ref("quizBanks").once("value"), readLinks()]);
  return Object.entries(banksSnap.val() || {})
    .map(([id, meta]) => ({ id, ...meta, levels: levelsOf(links, id) }))
    .sort((a, b) => (a.levels[0] || 0) - (b.levels[0] || 0));
}

async function getBankQuestions(bankId) {
  const bank = await getBank(bankId);
  if (!bank) throw new BankError("Question sheet not found", 404);
  return bank.questions;
}

function levelsOf(links, bankId) {
  return Object.keys(links).filter((l) => links[l] === bankId).map(Number).sort((a, b) => a - b);
}

// ─── Validation ───────────────────────────────────────────────────────────────

function parseLevel(value, name) {
  const level = Number(value);
  if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) {
    throw new BankError(`${name} must be a whole number from 1 to ${MAX_LEVEL}`);
  }
  return level;
}

function parseMaxDisplay(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count < 1) {
    throw new BankError("Max questions to display must be a whole number of 1 or more");
  }
  return count;
}

function parseQuestions(questions) {
  if (!Array.isArray(questions) || questions.length === 0) {
    throw new BankError("Add at least one question");
  }
  if (questions.length > MAX_QUESTIONS) {
    throw new BankError(`A sheet can have at most ${MAX_QUESTIONS} questions`);
  }
  return questions.map((q, i) => {
    const questionText = String(q?.questionText ?? "").trim();
    const correctAnswer = String(q?.correctAnswer ?? "").trim();
    if (!questionText || !correctAnswer) {
      throw new BankError(`Question ${i + 1} needs question text and a correct answer`);
    }
    const timeLimit = Number(q.timeLimit);
    return {
      questionText,
      correctAnswer,
      answerType: "manual",
      explanation: String(q.explanation ?? "").trim(),
      timeLimit: timeLimit >= 1 ? timeLimit : DEFAULT_TIME_LIMIT,
    };
  });
}

// ─── Writes ───────────────────────────────────────────────────────────────────

// Adds to `updates` the removal of every listed bank that no level uses any more.
function removeUnusedBanks(updates, bankIds, links) {
  const inUse = new Set(Object.values(links));
  const unused = [...new Set(bankIds)].filter((id) => id && !inUse.has(id));
  for (const id of unused) {
    updates[`quizBanks/${id}`] = null;
    updates[`quizBankQuestions/${id}`] = null;
  }
  return unused.length;
}

async function commit(updates, quizCountChange) {
  if (quizCountChange !== 0) {
    updates["_counts/quizzes"] = admin.database.ServerValue.increment(quizCountChange);
  }
  try {
    await db.ref().update(updates);
  } finally {
    clearCache();
  }
}

// Saves one sheet and links every level in the range to it, in a single write.
// Sheets those levels used before are removed once no other level needs them.
async function createBank(input) {
  const fromLevel = parseLevel(input?.fromLevel, "From level");
  const toLevel = parseLevel(input?.toLevel, "To level");
  if (fromLevel > toLevel) throw new BankError("From level cannot be greater than To level");
  const maxDisplayQuestions = parseMaxDisplay(input.maxDisplayQuestions ?? DEFAULT_MAX_DISPLAY);
  const questions = parseQuestions(input.questions);

  const links = await readLinks();
  const bankId = db.ref("quizBanks").push().key;
  const replaced = [];
  const levels = [];
  const updates = {
    [`quizBanks/${bankId}`]: {
      maxDisplayQuestions,
      questionCount: questions.length,
      createdAt: admin.database.ServerValue.TIMESTAMP,
      updatedAt: admin.database.ServerValue.TIMESTAMP,
    },
    [`quizBankQuestions/${bankId}`]: questions,
  };
  for (let level = fromLevel; level <= toLevel; level++) {
    replaced.push(links[level]);
    links[level] = bankId;
    levels.push(level);
    updates[`quizLevelBanks/${level}`] = bankId;
    updates[`quizLevels/${level}`] = true;
  }
  const removed = removeUnusedBanks(updates, replaced, links);
  await commit(updates, 1 - removed);
  return { id: bankId, levels, questionCount: questions.length, maxDisplayQuestions };
}

async function updateMaxDisplay(bankId, value) {
  const maxDisplayQuestions = parseMaxDisplay(value);
  const snap = await db.ref(`quizBanks/${bankId}`).once("value");
  if (!snap.exists()) throw new BankError("Question sheet not found", 404);
  await commit(
    {
      [`quizBanks/${bankId}/maxDisplayQuestions`]: maxDisplayQuestions,
      [`quizBanks/${bankId}/updatedAt`]: admin.database.ServerValue.TIMESTAMP,
    },
    0
  );
}

// Deletes a sheet. Its levels go back to their own /quizzes/{level} questions, if any.
async function deleteBank(bankId) {
  const snap = await db.ref(`quizBanks/${bankId}`).once("value");
  if (!snap.exists()) throw new BankError("Question sheet not found", 404);
  const levels = levelsOf(await readLinks(), bankId);
  const updates = { [`quizBanks/${bankId}`]: null, [`quizBankQuestions/${bankId}`]: null };
  for (const level of levels) updates[`quizLevelBanks/${level}`] = null;
  await commit(updates, -1);
  return { levels };
}

// Disconnects one level so it uses its own questions again.
async function unlinkLevel(value) {
  const level = parseLevel(value, "Level");
  const links = await readLinks();
  const bankId = links[level];
  if (!bankId) return;
  delete links[level];
  const updates = { [`quizLevelBanks/${level}`]: null };
  const removed = removeUnusedBanks(updates, [bankId], links);
  await commit(updates, -removed);
}

module.exports = {
  BankError,
  getBankQuizzesForLevel,
  listBanks,
  getBankQuestions,
  createBank,
  updateMaxDisplay,
  deleteBank,
  unlinkLevel,
  clearCache,
};
