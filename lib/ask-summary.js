// The short AI summary shown above the Ask answer. It is optional: the answer works without it.
// - Saved in ai_cache (stage "ask"), so a repeated question makes no API call.
// - Uses the flash-lite model, so it never touches the flash daily quota.
// - If Gemini fails, hits its limit or is slow, we return a reason and the page shows the plain answer.
// - Any ID in the summary that is not in the answer's own sources makes us throw the summary away.

const { callGemini } = require("./gemini");
const { ASK_MODEL } = require("./config");
const { hashOf, getAiCache, saveAiCache } = require("./cache");

const ASK_VERSION = "v1";
const TIMEOUT_MS = 25000;
const QUOTA_PAUSE_MS = 30 * 60 * 1000; // after a daily-limit error, stop calling for 30 minutes
const OTHER_PAUSE_MS = 2 * 60 * 1000;

const SYSTEM = `You summarise an answer for an ops person at a food delivery company (fictional demo data).
Use ONLY the context given. Do not add facts, numbers or steps that are not in it.
Write 2 to 4 short sentences:
1. What the SOP says to do (cite the SOP and step IDs).
2. If "practice" is not empty, say where real practice differs from the SOP or was already updated, and how many cases (cite thread IDs).
3. If a practice is marked contested, say that a similar fix failed and why (use the failed-fix lesson).
Cite IDs exactly as given, for example SOP-01-S1 or thread A5. Never invent an ID. Plain text, no markdown.`;

const SCHEMA = { type: "OBJECT", properties: { summary: { type: "STRING" } }, required: ["summary"] };

function breaker() {
  if (!globalThis.__askAi) globalThis.__askAi = { blockedUntil: 0, reason: null };
  return globalThis.__askAi;
}

// The part of the answer the model is allowed to see.
function contextOf(answer) {
  return {
    sop: `${answer.matched.sopId} ${answer.matched.title} (version ${answer.matched.version})`,
    steps: answer.steps.map((s) => ({ id: s.step_id, text: s.text })),
    practice: answer.practice.map((p) => ({
      step: p.stepId,
      state: p.state,
      contested: p.contested,
      what: p.summary,
      cases: p.casesText,
      threads: p.threads,
      proposedStep: p.newStep,
      failedFix: p.failedFix,
    })),
    cases: answer.cases.map((c) => ({ thread: c.threadId, sop: c.sopId, status: c.status, summary: c.summary })),
  };
}

// The saved-answer key. It changes when the question, the model or anything the model sees changes.
function summaryKey(answer) {
  return hashOf({ v: ASK_VERSION, model: ASK_MODEL, q: answer.question.toLowerCase().replace(/\s+/g, " "), context: contextOf(answer) });
}

// Every SOP, step, ticket and thread ID in the text must come from the answer itself.
function unknownIds(text, answer) {
  const allowed = new Set([
    ...answer.sources.sops,
    ...answer.sources.threads,
    ...answer.sources.tickets,
    ...answer.steps.map((s) => s.step_id),
    ...answer.practice.map((p) => p.stepId),
    ...answer.cases.map((c) => c.message?.messageId).filter(Boolean),
  ]);
  const found = text.match(/SOP-\d{2}(?:-S\d+)?|TKT-\d{4}|\b[A-G]\d{1,2}(?:-M\d{2})?\b/g) || [];
  return found.filter((id) => !allowed.has(id));
}

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error("Gemini did not answer in time"), { timeout: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Returns { summary, cached, model } or { summary: null, reason } where reason is quota | busy | invalid | none.
async function getSummary(db, answer) {
  if (!answer.matched) return { summary: null, reason: "none" };

  const context = contextOf(answer);
  const hash = summaryKey(answer);
  const saved = await getAiCache(db, "ask", hash);
  if (saved) return { summary: saved.summary, cached: true, model: ASK_MODEL };

  const b = breaker();
  if (Date.now() < b.blockedUntil) return { summary: null, reason: b.reason };

  try {
    const out = await withTimeout(
      callGemini({
        model: ASK_MODEL,
        system: SYSTEM,
        user: `Question: ${answer.question}\n\nContext:\n${JSON.stringify(context, null, 1)}`,
        schema: SCHEMA,
        maxAttempts: 2,
      }),
      TIMEOUT_MS
    );
    const summary = String(out.summary || "").trim();
    if (!summary || unknownIds(summary, answer).length > 0) return { summary: null, reason: "invalid" };
    await saveAiCache(db, "ask", hash, { summary });
    return { summary, cached: false, model: ASK_MODEL };
  } catch (err) {
    const quota = /HTTP 429|rate limit|quota/i.test(err.message);
    b.reason = quota ? "quota" : "busy";
    b.blockedUntil = Date.now() + (quota ? QUOTA_PAUSE_MS : OTHER_PAUSE_MS);
    return { summary: null, reason: b.reason };
  }
}

module.exports = { getSummary, summaryKey, unknownIds };
