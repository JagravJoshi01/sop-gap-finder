// Gap pipeline, part 1: Group.
// For each SOP, ask Gemini to group its deviations by meaning (one call per SOP).
// The same call also checks that each deviation's cited message really shows the claimed behaviour;
// deviations that fail the check are dismissed with a reason and never counted.
// Saves clusters, links each deviation to its cluster, and records dismissed ones.
// Answers are cached by input, so an unchanged SOP makes no API call. Use --force to redo.
const { connect } = require("./db");
const { GROUP_MODEL } = require("../lib/config");
const { loadCases } = require("../lib/cases");
const { callGemini, apiCallCount } = require("../lib/gemini");
const { hashOf, getAiCache, saveAiCache } = require("../lib/cache");
const { GROUP_VERSION, GROUP_SYSTEM, GROUP_SCHEMA, buildGroupPrompt } = require("../lib/prompts");

// Make the model's answer safe to save.
// Support check: a deviation is kept only if the model confirmed it is supported by the cited message.
// - verdict "silent" or "contradicts" -> dismissed, with the model's reason
// - no verdict at all -> dismissed too ("not confirmed"), because unconfirmed is not supported
// Grouping: only supported deviations go into clusters. An id used twice keeps its first cluster.
// A supported deviation the model forgot to cluster becomes its own cluster, so nothing is lost silently.
function normalize(result, deviations, stepIds) {
  const verdicts = new Map();
  for (const s of Array.isArray(result?.support) ? result.support : []) verdicts.set(s.deviation_id, s);

  const dismissed = [];
  const supportedIds = new Set();
  let unconfirmed = 0;
  for (const d of deviations) {
    const v = verdicts.get(d.id);
    if (!v) {
      unconfirmed++;
      dismissed.push({ deviation_id: d.id, reason: "Not confirmed: the support check gave no verdict for this deviation." });
    } else if (v.verdict !== "shows_behaviour") {
      // Only "shows_behaviour" counts as supported. "silent" and "contradicts" are dismissed.
      dismissed.push({ deviation_id: d.id, reason: `${v.verdict || "no verdict"}: ${String(v.reason || "").trim()}` });
    } else {
      supportedIds.add(d.id);
    }
  }

  const used = new Set();
  const clusters = [];
  for (const c of Array.isArray(result?.clusters) ? result.clusters : []) {
    const ids = (c.deviation_ids || []).filter((id) => supportedIds.has(id) && !used.has(id));
    ids.forEach((id) => used.add(id));
    if (ids.length === 0 || !c.label) continue;
    clusters.push({
      label: c.label.trim(),
      summary: (c.summary || "").trim(),
      sop_step_id: stepIds.has(c.sop_step_id) ? c.sop_step_id : null,
      deviation_ids: ids,
    });
  }

  for (const d of deviations) {
    if (!supportedIds.has(d.id) || used.has(d.id)) continue;
    clusters.push({
      label: d.pattern_key.replace(/_/g, " "),
      summary: d.description,
      sop_step_id: d.sop_step_id,
      deviation_ids: [d.id],
    });
  }
  return { clusters, dismissed, unconfirmed };
}

async function save(client, sopId, grouped) {
  await client.query("begin");
  try {
    await client.query("update deviations set cluster_id = null, dismissed_reason = null where sop_id = $1", [sopId]);
    await client.query("delete from deviation_clusters where sop_id = $1", [sopId]);
    for (const c of grouped.clusters) {
      const res = await client.query(
        "insert into deviation_clusters (sop_id, sop_step_id, label, summary) values ($1,$2,$3,$4) returning id",
        [sopId, c.sop_step_id, c.label, c.summary]
      );
      await client.query("update deviations set cluster_id = $1 where id = any($2)", [res.rows[0].id, c.deviation_ids]);
    }
    for (const d of grouped.dismissed) {
      await client.query("update deviations set dismissed_reason = $1 where id = $2", [d.reason, d.deviation_id]);
    }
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
    const casesByTicket = Object.fromEntries(cases.map((c) => [c.ticket_id, c]));
    const devRows = (
      await client.query(
        "select id::int as id, ticket_id, thread_id, sop_id, sop_step_id, type, description, pattern_key, evidence from deviations order by id"
      )
    ).rows;

    const sopIds = [...new Set(devRows.map((d) => d.sop_id))].sort();
    log(`Group: ${devRows.length} deviations in ${sopIds.length} SOPs, model ${GROUP_MODEL}${force ? " (forced)" : ""}`);

    // Clusters for SOPs that no longer have any deviations are removed.
    await client.query("delete from deviation_clusters where sop_id <> all($1)", [sopIds.length ? sopIds : [""]]);

    let skipped = 0;
    for (const sopId of sopIds) {
      const deviations = devRows.filter((d) => d.sop_id === sopId);
      const sopCases = cases.filter((c) => c.sop_id === sopId);
      const involved = [...new Set(deviations.map((d) => d.ticket_id))].map((t) => casesByTicket[t]);
      const prompt = buildGroupPrompt({
        sopId,
        title: sopCases[0].sop_title,
        steps: sopCases[0].sopSteps,
        deviations,
        cases: involved,
      });
      const hash = hashOf({ v: GROUP_VERSION, model: GROUP_MODEL, prompt });

      let result = force ? null : await getAiCache(client, "group", hash);
      if (result) {
        skipped++;
      } else {
        result = await callGemini({ model: GROUP_MODEL, system: GROUP_SYSTEM, user: prompt, schema: GROUP_SCHEMA });
        await saveAiCache(client, "group", hash, result);
      }
      const grouped = normalize(result, deviations, new Set(sopCases[0].sopSteps.map((s) => s.step_id)));
      await save(client, sopId, grouped);
      log(
        `${sopId}: ${deviations.length} deviations -> ${grouped.clusters.length} clusters, ${grouped.dismissed.length} dismissed${grouped.unconfirmed ? ` (${grouped.unconfirmed} had no verdict)` : ""}`
      );
    }
    const apiCalls = apiCallCount() - startCalls;
    log(`\nDone. API calls this run: ${apiCalls}, from cache: ${skipped}.`);
    return { sops: sopIds.length, apiCalls, cached: skipped };
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  run({ force: process.argv.includes("--force") }).catch((err) => {
    console.error("Group failed:", err.message);
    process.exit(1);
  });
}
