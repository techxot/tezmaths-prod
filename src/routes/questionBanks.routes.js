const express = require("express");
const router = express.Router();
const banks = require("../services/questionBank.service");
const { invalidate } = require("../services/content.service");

// Mounted at /api/quizzes/banks behind verifyAdmin (see index.js).

const handle = (label, fn) => async (req, res) => {
  try {
    return res.json(await fn(req));
  } catch (error) {
    if (error instanceof banks.BankError) {
      return res.status(error.status).json({ error: { message: error.message } });
    }
    console.error(`[questionBanks] ${label} error:`, error.message);
    return res.status(500).json({ error: { message: "Something went wrong with the question sheet. Please try again." } });
  }
};

// Bank ids are Firebase push ids; reject anything that could address another path.
router.param("bankId", (req, res, next, bankId) => {
  if (!/^[A-Za-z0-9_-]+$/.test(bankId)) {
    return res.status(400).json({ error: { message: "Invalid question sheet id" } });
  }
  next();
});

// List all shared sheets with the levels using them (without questions)
router.get("/", handle("list", async () => ({ banks: await banks.listBanks() })));

// Upload one sheet for a range: { fromLevel, toLevel, maxDisplayQuestions, questions }
router.post("/", handle("create", async (req) => {
  const bank = await banks.createBank(req.body);
  await invalidate("quizLevels"); // newly added levels must appear in level select
  return { bank };
}));

// Disconnect one level from its shared sheet
router.delete("/levels/:level", handle("unlink", async (req) => {
  await banks.unlinkLevel(req.params.level);
  return { success: true };
}));

router.get("/:bankId/questions", handle("questions", async (req) => ({
  questions: await banks.getBankQuestions(req.params.bankId),
})));

router.patch("/:bankId", handle("update", async (req) => {
  await banks.updateMaxDisplay(req.params.bankId, req.body?.maxDisplayQuestions);
  return { success: true };
}));

router.delete("/:bankId", handle("delete", async (req) => banks.deleteBank(req.params.bankId)));

module.exports = router;
