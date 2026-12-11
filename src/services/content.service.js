const { db } = require("../config/firebase");

// Content Cache Service: provides in-memory and Firebase persistent caching for static content.

// ─── In-memory caches ─────────────────────────────────────────────────────────
const practiceTopicsCache = { data: null };
const practiceQuestionsCache = new Map(); // keyed by topicId
const quizLevelsCache = { data: null };
const videosCache = { data: null };
const studyWallCache = { data: null };
const appConfigCache = { data: null };
const studyTopicsCache = { data: null };
const studyContentsCache = new Map(); // keyed by topicId

// ─── Firebase persistent cache helpers ───────────────────────────────────────

async function loadFromFbCache(key) {
  try {
    const snap = await db.ref(`_cache/content/${key}`).once("value");
    if (!snap.exists()) return null;
    const entry = snap.val();
    if (!entry || entry.data === undefined || entry.data === null) return null;
    return entry.data;
  } catch {
    return null;
  }
}

async function saveToFbCache(key, data) {
  try {
    await db.ref(`_cache/content/${key}`).set({ data, savedAt: Date.now() });
  } catch (err) {
    console.warn(`[content.service] Firebase cache write failed for ${key}:`, err.message);
  }
}

async function deleteFromFbCache(key) {
  try {
    await db.ref(`_cache/content/${key}`).remove();
  } catch (_) {}
}

// ─── Practice Topics ──────────────────────────────────────────────────────────

async function getPracticeTopics() {
  if (practiceTopicsCache.data !== null) return practiceTopicsCache.data;

  // L2: Firebase cache node
  const fbData = await loadFromFbCache("practiceTopics");
  if (fbData !== null) {
    practiceTopicsCache.data = fbData;
    return fbData;
  }

  // L3: Real source
  const snapshot = await db.ref("practiceTopics").once("value");
  const data = snapshot.exists() ? snapshot.val() : [];
  practiceTopicsCache.data = data;
  await saveToFbCache("practiceTopics", data);
  return data;
}

// ─── Practice Questions (per topicId) ─────────────────────────────────────────

async function getPracticeQuestions(topicId) {
  if (practiceQuestionsCache.has(topicId)) return practiceQuestionsCache.get(topicId);

  // L2: Firebase cache node
  const fbData = await loadFromFbCache(`practiceQuestions/${topicId}`);
  if (fbData !== null) {
    practiceQuestionsCache.set(topicId, fbData);
    return fbData;
  }

  // L3: Real source
  const snapshot = await db.ref(`practiceQuestions/${topicId}`).once("value");
  const data = snapshot.exists() ? snapshot.val() : [];
  practiceQuestionsCache.set(topicId, data);
  await saveToFbCache(`practiceQuestions/${topicId}`, data);
  return data;
}

// ─── Quiz Levels ──────────────────────────────────────────────────────────────

async function getQuizLevels() {
  if (quizLevelsCache.data !== null) return quizLevelsCache.data;

  const fbData = await loadFromFbCache("quizLevels");
  if (fbData !== null) {
    quizLevelsCache.data = fbData;
    return fbData;
  }

  const snapshot = await db.ref("quizLevels").once("value");
  const data = snapshot.exists() ? snapshot.val() : [];
  quizLevelsCache.data = data;
  await saveToFbCache("quizLevels", data);
  return data;
}

// ─── Videos ───────────────────────────────────────────────────────────────────

async function getVideos() {
  if (videosCache.data !== null) return videosCache.data;

  const fbData = await loadFromFbCache("videos");
  if (fbData !== null) {
    videosCache.data = fbData;
    return fbData;
  }

  const snapshot = await db.ref("videos").once("value");
  const data = snapshot.exists() ? snapshot.val() : [];
  videosCache.data = data;
  await saveToFbCache("videos", data);
  return data;
}

// ─── Study Wall ───────────────────────────────────────────────────────────────

async function getStudyWall() {
  if (studyWallCache.data !== null) return studyWallCache.data;

  const fbData = await loadFromFbCache("studyWall");
  if (fbData !== null) {
    studyWallCache.data = fbData;
    return fbData;
  }

  const snapshot = await db.ref("studyWall").once("value");
  const data = snapshot.exists() ? snapshot.val() : [];
  studyWallCache.data = data;
  await saveToFbCache("studyWall", data);
  return data;
}

// ─── App Config (combined settings) ───────────────────────────────────────────

async function getAppConfig() {
  if (appConfigCache.data !== null) return appConfigCache.data;

  const fbData = await loadFromFbCache("appConfig");
  if (fbData !== null) {
    appConfigCache.data = fbData;
    return fbData;
  }

  const [adSettingsSnap, subscriptionPricingSnap, practiceTimerSnap, practiceLevelSnap, featureLocksSnap] = await Promise.all([
    db.ref("adSettings").once("value"),
    db.ref("subscriptionPricing").once("value"),
    db.ref("practiceTimerDurations").once("value"),
    db.ref("practiceLevelSettings").once("value"),
    db.ref("featureLocks").once("value"),
  ]);

  const data = {
    adSettings: adSettingsSnap.exists() ? adSettingsSnap.val() : {},
    subscriptionPricing: subscriptionPricingSnap.exists() ? subscriptionPricingSnap.val() : {},
    practiceTimerDurations: practiceTimerSnap.exists() ? practiceTimerSnap.val() : {},
    practiceLevelSettings: practiceLevelSnap.exists() ? practiceLevelSnap.val() : {},
    featureLocks: featureLocksSnap.exists() ? featureLocksSnap.val() : {},
  };

  appConfigCache.data = data;
  await saveToFbCache("appConfig", data);
  return data;
}

// ─── Study Topics ─────────────────────────────────────────────────────────────

async function getStudyTopics() {
  if (studyTopicsCache.data !== null) return studyTopicsCache.data;

  const fbData = await loadFromFbCache("studyTopics");
  if (fbData !== null) {
    studyTopicsCache.data = fbData;
    return fbData;
  }

  const snapshot = await db.ref("studyTopics").once("value");
  const data = snapshot.exists() ? snapshot.val() : {};
  studyTopicsCache.data = data;
  await saveToFbCache("studyTopics", data);
  return data;
}

// ─── Study Contents (per topicId) ─────────────────────────────────────────────

async function getStudyContent(topicId) {
  if (studyContentsCache.has(topicId)) return studyContentsCache.get(topicId);

  const fbData = await loadFromFbCache(`studyContents/${topicId}`);
  if (fbData !== null) {
    studyContentsCache.set(topicId, fbData);
    return fbData;
  }

  const snapshot = await db.ref(`studyContents/${topicId}`).once("value");
  const data = snapshot.exists() ? snapshot.val() : {};
  studyContentsCache.set(topicId, data);
  await saveToFbCache(`studyContents/${topicId}`, data);
  return data;
}

// ─── Cache Invalidation ───────────────────────────────────────────────────────

async function invalidate(cacheKey, topicId) {
  switch (cacheKey) {
    case "practiceTopics":
      practiceTopicsCache.data = null;
      await deleteFromFbCache("practiceTopics");
      break;
    case "practiceQuestions":
      if (topicId) {
        practiceQuestionsCache.delete(topicId);
        await deleteFromFbCache(`practiceQuestions/${topicId}`);
      } else {
        practiceQuestionsCache.clear();
        await deleteFromFbCache("practiceQuestions");
      }
      break;
    case "quizLevels":
      quizLevelsCache.data = null;
      await deleteFromFbCache("quizLevels");
      break;
    case "videos":
      videosCache.data = null;
      await deleteFromFbCache("videos");
      break;
    case "studyWall":
      studyWallCache.data = null;
      await deleteFromFbCache("studyWall");
      break;
    case "studyTopics":
      studyTopicsCache.data = null;
      break;
    case "studyContents":
      studyContentsCache.clear();
      break;
    case "appConfig":
      appConfigCache.data = null;
      await deleteFromFbCache("appConfig");
      break;
    default:
      return false;
  }
  return true;
}

async function invalidateAll() {
  practiceTopicsCache.data = null;
  practiceQuestionsCache.clear();
  quizLevelsCache.data = null;
  videosCache.data = null;
  studyWallCache.data = null;
  studyTopicsCache.data = null;
  studyContentsCache.clear();
  appConfigCache.data = null;
  try { await db.ref("_cache/content").remove(); } catch (_) {}
}

module.exports = {
  getPracticeTopics,
  getPracticeQuestions,
  getQuizLevels,
  getVideos,
  getStudyWall,
  getStudyTopics,
  getStudyContent,
  getAppConfig,
  invalidate,
  invalidateAll,
};
