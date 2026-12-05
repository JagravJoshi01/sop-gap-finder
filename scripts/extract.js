// Step 2 of the pipeline: Extract.
// For each thread, ask Gemini what steps were actually taken and save them to case_steps.
// Unchanged threads are skipped (cached). Use --force to redo all.
// After it finishes it prints the steps for A5 and one other thread; use --show A5,B2 to choose.
const { connect } = require("./db");
const { EXTRACT_MODEL } = require("../lib/config");
const { loadCases } = require("../lib/cases");
const { callGemini, apiCallCount } = require("../lib/gemini");
const { hashOf, isCached, saveCache } = require("../lib/cache");
const { printCaseSteps } = require("../lib/print-steps");
const { EXTRACT_VERSION, OUTCOMES, EXTRACT_SYSTEM, EXTRACT_SCHEMA, buildExtractPrompt } = require("../lib/prompts");

const STAGE = "extract";

function argValue(name) {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : null;
}

// Turn the model's answer into clean rows. Drop empty steps, fix bad values.
function cleanSteps(result, messageIds) {
  const raw = Array.isArray(result?.steps) ? result.steps : [];
  return raw
    .filter((s) => s && typeof s.action === "string" && s.action.trim())
    .map((s, i) => ({
      step_order: i + 1,
      action: s.action.trim(),
      who: s.who || "unknown",
      amount_or_limit: s.amount_or_limit || null,
      outcome: OUTCOMES.includes(s.outcome) ? s.outcome : "done",
      source_message_id: messageIds.has(s.source_message_id) ? s.source_message_id : null,
    }));
}

async function saveSteps(client, c, steps, hash) {
  await client.query("begin");
  try {
    await client.query("delete from case_steps where ticket_id = $1", [c.ticket_id]);
    for (const s of steps) {
      await client.query(
        `insert into case_steps
           (ticket_id, thread_id, sop_id, step_order, action, who, amount_or_limit, outcome, source_message_id, model)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [c.ticket_id, c.thread_id, c.sop_id, s.step_order, s.action, s.who, s.amount_or_limit, s.outcome, s.source_message_id, EXTRACT_MODEL]
      );
    }
    await saveCache(client, STAGE, c.ticket_id, hash);
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  }
}

// Can be called from the web app (runner) or from the command line (bottom of this file).
// show: null = print nothing, "default" = A5 plus one other thread, or an array of thread IDs.
async function run({ force = false, onlyMissing = false, show = null, log = console.log } = {}) {
  const client = await connect();
  const startCalls = apiCallCount();
  try {
    const cases = await loadCases(client);
    log(`Extract: ${cases.length} threads, model ${EXTRACT_MODEL}${force ? " (forced)" : ""}`);

    let skipped = 0;
    for (const [i, c] of cases.entries()) {
      const prompt = buildExtractPrompt(c);
      const hash = hashOf({ v: EXTRACT_VERSION, model: EXTRACT_MODEL, prompt });
      const label = `[${i + 1}/${cases.length}] ${c.thread_id} (${c.ticket_id})`;

      // --missing: only extract threads that have no case_steps yet, whatever model made the others.
      if (onlyMissing) {
        const has = await client.query("select 1 from case_steps where ticket_id = $1 limit 1", [c.ticket_id]);
        if (has.rowCount > 0) {
          log(`${label} already extracted, skipped`);
          skipped++;
          continue;
        }
      }
      if (!force && !onlyMissing && (await isCached(client, STAGE, c.ticket_id, hash))) {
        log(`${label} cached, skipped`);
        skipped++;
        continue;
      }
      const result = await callGemini({ model: EXTRACT_MODEL, system: EXTRACT_SYSTEM, user: prompt, schema: EXTRACT_SCHEMA });
      const steps = cleanSteps(result, new Set(c.messages.map((m) => m.message_id)));
      await saveSteps(client, c, steps, hash);
      log(`${label} ${steps.length} steps saved`);
    }

    const total = await client.query("select count(*) n, count(distinct thread_id) t from case_steps");
    const apiCalls = apiCallCount() - startCalls;
    log(`\nDone. API calls this run: ${apiCalls}, cached/skipped: ${skipped}.`);
    log(`case_steps: ${total.rows[0].n} rows across ${total.rows[0].t} threads.`);

    // Sanity-check output (command line only): the steps of A5 plus one thread from a different SOP.
    let toShow = Array.isArray(show) ? show : [];
    if (show === "default") {
      const a5 = cases.find((c) => c.thread_id === "A5");
      const other = cases.find((c) => !a5 || c.sop_id !== a5.sop_id);
      toShow = ["A5", other?.thread_id].filter(Boolean);
    }
    for (const id of toShow) await printCaseSteps(client, id);

    return { threads: cases.length, steps: Number(total.rows[0].n), apiCalls, cached: skipped };
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  const showArg = argValue("--show");
  run({
    force: process.argv.includes("--force"),
    onlyMissing: process.argv.includes("--missing"),
    show: showArg ? showArg.split(",").filter(Boolean) : "default",
  }).catch((err) => {
    console.error("Extract failed:", err.message);
    process.exit(1);
  });
}
