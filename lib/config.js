// Settings for the pipeline. Change here or override in .env.
require("dotenv").config();

// gemini-2.5-flash is closed to new API keys (404). Extraction uses gemini-3.5-flash.
// Compare uses flash-lite by default so its 26 calls do not share the free daily quota with extraction.
const EXTRACT_MODEL = process.env.GEMINI_EXTRACT_MODEL || "gemini-3.5-flash";
const COMPARE_MODEL = process.env.GEMINI_COMPARE_MODEL || "gemini-3.5-flash-lite";

// Grouping and drafting use flash-lite for now. Switch to gemini-3.5-flash once its daily quota is back.
const GROUP_MODEL = process.env.GEMINI_GROUP_MODEL || "gemini-3.5-flash-lite";
const DRAFT_MODEL = process.env.GEMINI_DRAFT_MODEL || "gemini-3.5-flash-lite";

// The Ask page summary. Flash-lite, so Ask never uses the flash daily quota.
const ASK_MODEL = process.env.GEMINI_ASK_MODEL || "gemini-3.5-flash-lite";

// Gap threshold: a cluster counts as a gap when at least this many NON-reopened cases share it.
// Threshold = the lower of GAP_MIN_CASES and GAP_MIN_SHARE of that SOP's cases.
const GAP_MIN_CASES = Number(process.env.GAP_MIN_CASES ?? 3);
const GAP_MIN_SHARE = Number(process.env.GAP_MIN_SHARE ?? 0.6);

function gapThreshold(totalCasesInSop) {
  const shareBased = Math.ceil(GAP_MIN_SHARE * totalCasesInSop);
  return Math.max(1, Math.min(GAP_MIN_CASES, shareBased));
}

module.exports = { EXTRACT_MODEL, COMPARE_MODEL, GROUP_MODEL, DRAFT_MODEL, ASK_MODEL, GAP_MIN_CASES, GAP_MIN_SHARE, gapThreshold };
