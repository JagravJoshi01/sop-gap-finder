// Prints deviations grouped by SOP, then by SOP step + type, with the cases that share each one.
// Shows the current gap threshold for each SOP. "Would qualify" is a preview only;
// Stage 3 does the real gap detection.
const { connect } = require("./db");
const { GAP_MIN_CASES, GAP_MIN_SHARE, gapThreshold } = require("../lib/config");
const { groupDeviations } = require("../lib/group-deviations");

async function main() {
  const client = await connect();
  try {
    const sops = await client.query(`
      select k.sop_id, s.title, count(*) as cases, sum((k.status = 'reopened')::int) as reopened
      from tickets k join sops s using (sop_id)
      group by k.sop_id, s.title order by k.sop_id`);
    const devs = await client.query(`
      select d.sop_id, d.sop_step_id, d.type, d.pattern_key, d.ticket_id, d.thread_id, d.description, d.evidence, k.status
      from deviations d join tickets k using (ticket_id)
      order by d.sop_id, d.sop_step_id, d.type, d.ticket_id`);

    const groups = groupDeviations(devs.rows);
    console.log(`Grouped by SOP step + type. Gap threshold setting: lower of ${GAP_MIN_CASES} cases or ${GAP_MIN_SHARE * 100}% of the SOP's cases`);
    console.log("(* = reopened case; WOULD QUALIFY = enough cases and none reopened, preview only)\n");

    for (const sop of sops.rows) {
      const n = Number(sop.cases);
      const threshold = gapThreshold(n);
      console.log(`${sop.sop_id} ${sop.title}  |  ${n} cases, ${sop.reopened} reopened  |  threshold: ${threshold}`);

      const mine = groups
        .filter((g) => g.sop_id === sop.sop_id)
        .sort((a, b) => b.case_count - a.case_count || String(a.sop_step_id).localeCompare(String(b.sop_step_id)));
      if (mine.length === 0) console.log("  (no deviations)");

      for (const g of mine) {
        const qualifies = g.case_count >= threshold && g.reopened_count === 0;
        const flag = qualifies ? "  << WOULD QUALIFY" : g.reopened_count > 0 && g.case_count >= threshold ? "  (blocked: has reopened case)" : "";
        console.log(`  - ${g.sop_step_id ?? "no step"}  ${g.type}  ${g.case_count}/${n} cases${flag}`);
        console.log(`      e.g. "${g.descriptions[0]}"`);
        console.log(`      evidence: ${g.evidence[0] ?? "n/a"}`);
        console.log(`      cases: ${g.cases.map((c) => `${c.ticket_id}/${c.thread_id}${c.status === "reopened" ? "*" : ""}`).join(", ")}`);
      }
      console.log("");
    }
    console.log(`Total: ${devs.rowCount} deviation rows in ${groups.length} groups.`);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
