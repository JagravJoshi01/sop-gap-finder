// Gap pipeline, part 3: Draft.
// For each gap, ask Gemini to write the new SOP step (one call per gap).
// The evidence quotes are NOT written by the model: they are copied from the deviations table.
// Re-running replaces pending drafts only. Approved and rejected proposals are kept.
// A gap that matches a rejected proposal (same step, 50%+ same cases) is not suggested again.
const { connect } = require("./db");
const { DRAFT_MODEL } = require("../lib/config");
const { loadCases } = require("../lib/cases");
const { callGemini, apiCallCount } = require("../lib/gemini");
const { hashOf, getAiCache, saveAiCache } = require("../lib/cache");
const { parseEvidence } = require("../lib/evidence");
const { DRAFT_VERSION, CHANGE_TYPES, DRAFT_SYSTEM, DRAFT_SCHEMA, buildDraftPrompt } = require("../lib/prompts");

function overlap(a, b) {
  const setA = new Set(a);
  const shared = b.filter((x) => setA.has(x)).length;
  const union = new Set([...a, ...b]).size;
  return union === 0 ? 0 : shared / union;
}

// Can be called from the web app (runner) or from the command line (bottom of this file).
async function run({ force = false, log = console.log } = {}) {
  const client = await connect();
  const startCalls = apiCallCount();
  try {
    const cases = await loadCases(client);
    const byTicket = Object.fromEntries(cases.map((c) => [c.ticket_id, c]));

    await client.query("delete from sop_proposals where status = 'pending'");

    const gaps = (await client.query("select * from deviation_clusters where is_gap order by sop_id, id")).rows;
    if (gaps.length === 0) {
      log("No gaps to draft. Run `npm run gaps` first.");
      return { gaps: 0, pending: 0, apiCalls: 0, cached: 0 };
    }
    const rejected = (await client.query("select sop_id, sop_step_id, ticket_ids from sop_proposals where status = 'rejected'")).rows;
    log(`Draft: ${gaps.length} gaps, model ${DRAFT_MODEL}${force ? " (forced)" : ""}`);

    let fromCache = 0;
    for (const gap of gaps) {
      const members = (
        await client.query(
          `select d.id, d.ticket_id, d.thread_id, d.type, d.sop_step_id, d.evidence, k.status
           from deviations d join tickets k using (ticket_id)
           where d.cluster_id = $1 and d.dismissed_reason is null order by d.ticket_id, d.id`,
          [gap.id]
        )
      ).rows;
      const ticketIds = [...new Set(members.map((m) => m.ticket_id))];
      const workedCases = ticketIds.filter((t) => byTicket[t].status !== "reopened").map((t) => byTicket[t]);
      const failedCases = ticketIds.filter((t) => byTicket[t].status === "reopened").map((t) => byTicket[t]);

      const blocked = rejected.find(
        (r) => r.sop_id === gap.sop_id && (r.sop_step_id || null) === (gap.sop_step_id || null) && overlap(r.ticket_ids || [], ticketIds) >= 0.5
      );
      if (blocked) {
        log(`${gap.sop_id} "${gap.label}": matches a rejected proposal, not suggested again`);
        continue;
      }

      const sopCase = workedCases[0];
      const affectedStep = sopCase.sopSteps.find((s) => s.step_id === gap.sop_step_id) || null;
      const prompt = buildDraftPrompt({
        sopId: gap.sop_id,
        title: sopCase.sop_title,
        steps: sopCase.sopSteps,
        affectedStep,
        cluster: gap,
        workedCases,
        failedCases,
      });
      const hash = hashOf({ v: DRAFT_VERSION, model: DRAFT_MODEL, prompt });

      let draft = force ? null : await getAiCache(client, "draft", hash);
      if (draft) fromCache++;
      else {
        draft = await callGemini({ model: DRAFT_MODEL, system: DRAFT_SYSTEM, user: prompt, schema: DRAFT_SCHEMA });
        await saveAiCache(client, "draft", hash, draft);
      }
      if (!draft?.new_step_text || !CHANGE_TYPES.includes(draft.change_type)) {
        log(`${gap.sop_id} "${gap.label}": model answer was not usable, skipped`);
        continue;
      }

      // All evidence quotes come from the deviations table.
      // One entry per distinct quote in a case. If one message backs several deviations, the types are merged.
      const evidenceByQuote = new Map();
      for (const m of members) {
        const parsed = parseEvidence(m.evidence);
        const key = `${m.ticket_id}|${parsed.message_id}|${parsed.quote.toLowerCase()}`;
        if (!evidenceByQuote.has(key)) {
          evidenceByQuote.set(key, {
            deviation_ids: [], ticket_id: m.ticket_id, thread_id: m.thread_id, types: [], status: m.status, ...parsed,
          });
        }
        const entry = evidenceByQuote.get(key);
        entry.deviation_ids.push(m.id);
        if (!entry.types.includes(m.type)) entry.types.push(m.type);
      }
      const evidence = [...evidenceByQuote.values()];
      const failedFix = failedCases.map((c) => ({
        ticket_id: c.ticket_id,
        thread_id: c.thread_id,
        reopen_count: c.reopen_count,
        resolution_summary: c.resolution_summary,
        quotes: evidence.filter((e) => e.ticket_id === c.ticket_id),
      }));

      await client.query(
        `insert into sop_proposals
           (cluster_id, sop_id, sop_step_id, old_step_text, new_step_text, change_type, rationale, conditions,
            failed_fix_lesson, evidence, failed_fix, ticket_ids, contested, model)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
        [
          gap.id, gap.sop_id, gap.sop_step_id, affectedStep ? affectedStep.text : null, draft.new_step_text.trim(), draft.change_type,
          draft.rationale, draft.conditions || [], draft.failed_fix_lesson || null, JSON.stringify(evidence),
          JSON.stringify(failedFix), ticketIds, gap.contested, DRAFT_MODEL,
        ]
      );
      log(`${gap.sop_id} "${gap.label}": draft saved${gap.contested ? " (contested)" : ""}`);
    }
    const n = await client.query("select count(*) n from sop_proposals where status = 'pending'");
    const apiCalls = apiCallCount() - startCalls;
    log(`\nDone. API calls this run: ${apiCalls}, from cache: ${fromCache}. Pending proposals: ${n.rows[0].n}.`);
    return { gaps: gaps.length, pending: Number(n.rows[0].n), apiCalls, cached: fromCache };
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  run({ force: process.argv.includes("--force") }).catch((err) => {
    console.error("Draft failed:", err.message);
    process.exit(1);
  });
}
