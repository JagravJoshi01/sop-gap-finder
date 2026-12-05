// Prints every gap with its draft SOP update, all evidence quotes and any failed fix.
// Clusters below the threshold are listed briefly at the end of each SOP.
const { connect } = require("./db");
const { GAP_MIN_CASES, GAP_MIN_SHARE } = require("../lib/config");

async function main() {
  const client = await connect();
  try {
    const sops = (await client.query(`
      select s.sop_id, s.title, count(k.*) as cases, sum((k.status = 'reopened')::int) as reopened
      from sops s join tickets k using (sop_id) group by s.sop_id, s.title order by s.sop_id`)).rows;
    const clusters = (await client.query("select * from deviation_clusters order by sop_id, is_gap desc, case_count desc, id")).rows;
    const proposals = (await client.query("select * from sop_proposals order by id")).rows;
    const dismissed = Number((await client.query("select count(*) n from deviations where dismissed_reason is not null")).rows[0].n);
    const stepText = Object.fromEntries((await client.query("select step_id, text from sop_steps")).rows.map((r) => [r.step_id, r.text]));

    console.log(`GAPS  (threshold: lower of ${GAP_MIN_CASES} cases or ${GAP_MIN_SHARE * 100}% of the SOP's cases; reopened cases do not count)\n`);
    let gapCount = 0;
    for (const sop of sops) {
      const mine = clusters.filter((c) => c.sop_id === sop.sop_id);
      if (mine.length === 0) continue;
      console.log(`${"=".repeat(78)}\n${sop.sop_id} ${sop.title}  |  ${sop.cases} cases, ${sop.reopened} reopened`);

      for (const c of mine.filter((x) => x.is_gap)) {
        gapCount++;
        const p = proposals.find((x) => x.cluster_id === c.id);
        console.log(`\n  GAP${c.contested ? "  ** CONTESTED **" : ""}: ${c.label}`);
        console.log(`  ${c.summary}`);
        console.log(`  ${c.case_count} cases (threshold ${c.threshold})` + (c.failed_count ? `, ${c.failed_count} failed fix` : ""));
        if (!p) {
          console.log("  (no draft yet, run `npm run draft`)");
          continue;
        }
        console.log(`\n  Change: ${p.change_type}${p.sop_step_id ? ` at ${p.sop_step_id}` : " (new step at the start)"}   status: ${p.status}`);
        console.log(`  OLD: ${p.old_step_text ?? "(none)"}`);
        console.log(`  NEW: ${p.new_step_text}`);
        console.log(`  Why: ${p.rationale}`);
        if (p.conditions?.length) console.log(`  Conditions: ${p.conditions.join("; ")}`);
        if (p.failed_fix?.length) {
          console.log("  FAILED FIX (reopened, not counted):");
          for (const f of p.failed_fix) {
            console.log(`    ${f.ticket_id}/${f.thread_id}, reopened ${f.reopen_count}x: ${f.resolution_summary}`);
            for (const q of f.quotes) console.log(`      ${q.message_id ?? "?"}: "${q.quote}"`);
          }
          if (p.failed_fix_lesson) console.log(`  Lesson: ${p.failed_fix_lesson}`);
        }
        console.log("  Evidence (all quotes):");
        for (const e of p.evidence.filter((x) => x.status !== "reopened")) {
          console.log(`    ${e.ticket_id}/${e.thread_id} ${e.message_id ?? "?"} [${(e.types || [e.type]).join("/")}]: "${e.quote}"`);
        }
      }

      const below = mine.filter((x) => !x.is_gap);
      if (below.length) {
        console.log("\n  Below threshold:");
        for (const c of below) {
          console.log(`    ${c.case_count}/${c.threshold}${c.failed_count ? ` +${c.failed_count} failed` : ""}  ${c.label}${c.sop_step_id ? ` (${c.sop_step_id}, "${stepText[c.sop_step_id].slice(0, 50)}...")` : ""}`);
        }
      }
      console.log("");
    }
    console.log(`${"=".repeat(78)}\n${gapCount} gaps (${clusters.filter((c) => c.contested).length} contested), ${proposals.length} drafts, ${dismissed} deviations dismissed by the grouping step.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
