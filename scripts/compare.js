// Step 3 of the pipeline: Compare.
// For each case, ask Gemini how the extracted steps differ from the SOP and save to deviations.
// Unchanged cases are skipped (cached). Use --force to redo all.
const { connect } = require("./db");
const { COMPARE_MODEL } = require("../lib/config");
const { loadCases } = require("../lib/cases");
const { callGemini, apiCallCount } = require("../lib/gemini");
const { hashOf, isCached, saveCache } = require("../lib/cache");
const {
  COMPARE_VERSION, DEVIATION_TYPES, COMPARE_SYSTEM, COMPARE_SCHEMA, buildComparePrompt,
} = require("../lib/prompts");

const STAGE = "compare";

// Keep only well-formed deviations. A sop_step_id that is not in this SOP becomes null.
function cleanDeviations(result, sopStepIds) {
  const raw = Array.isArray(result?.deviations) ? result.deviations : [];
  return raw
    .filter((d) => d && DEVIATION_TYPES.includes(d.type) && d.description && d.pattern_key && d.evidence)
    .map((d) => ({
      type: d.type,
      sop_step_id: sopStepIds.has(d.sop_step_id) ? d.sop_step_id : null,
      case_step_orders: Array.isArray(d.case_step_orders) ? d.case_step_orders.filter(Number.isInteger) : [],
      evidence: String(d.evidence || "").trim(),
      description: d.description.trim(),
      pattern_key: d.pattern_key.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, ""),
    }));
}

async function saveDeviations(client, c, deviations, hash) {
  await client.query("begin");
  try {
    await client.query("delete from deviations where ticket_id = $1", [c.ticket_id]);
    for (const d of deviations) {
      await client.query(
        `insert into deviations
           (ticket_id, thread_id, sop_id, sop_step_id, type, case_step_orders, description, pattern_key, evidence, model)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [c.ticket_id, c.thread_id, c.sop_id, d.sop_step_id, d.type, d.case_step_orders, d.description, d.pattern_key, d.evidence, COMPARE_MODEL]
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
async function run({ force = false, log = console.log } = {}) {
  const client = await connect();
  const startCalls = apiCallCount();
  try {
    const cases = await loadCases(client);
    const stepRows = await client.query(
      "select ticket_id, step_order, action, who, amount_or_limit, outcome from case_steps order by ticket_id, step_order"
    );
    const stepsByTicket = {};
    for (const s of stepRows.rows) (stepsByTicket[s.ticket_id] ||= []).push(s);

    if (stepRows.rowCount === 0) throw new Error("No case_steps found. Run `npm run extract` first.");
    log(`Compare: ${cases.length} cases, model ${COMPARE_MODEL}${force ? " (forced)" : ""}`);

    let skipped = 0;
    for (const [i, c] of cases.entries()) {
      const label = `[${i + 1}/${cases.length}] ${c.ticket_id} vs ${c.sop_id}`;
      const caseSteps = stepsByTicket[c.ticket_id];
      if (!caseSteps) {
        log(`${label} no extracted steps, skipped`);
        continue;
      }
      const prompt = buildComparePrompt(c, caseSteps);
      const hash = hashOf({ v: COMPARE_VERSION, model: COMPARE_MODEL, prompt });

      if (!force && (await isCached(client, STAGE, c.ticket_id, hash))) {
        log(`${label} cached, skipped`);
        skipped++;
        continue;
      }
      const result = await callGemini({ model: COMPARE_MODEL, system: COMPARE_SYSTEM, user: prompt, schema: COMPARE_SCHEMA });
      const deviations = cleanDeviations(result, new Set(c.sopSteps.map((s) => s.step_id)));
      await saveDeviations(client, c, deviations, hash);
      log(`${label} ${deviations.length} deviations saved`);
    }

    const total = await client.query("select count(*) n from deviations");
    const apiCalls = apiCallCount() - startCalls;
    log(`\nDone. API calls this run: ${apiCalls}, cached/skipped: ${skipped}.`);
    log(`deviations: ${total.rows[0].n} rows. Run \`npm run show\` to see them grouped.`);
    return { cases: cases.length, deviations: Number(total.rows[0].n), apiCalls, cached: skipped };
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  run({ force: process.argv.includes("--force") }).catch((err) => {
    console.error("Compare failed:", err.message);
    process.exit(1);
  });
}
