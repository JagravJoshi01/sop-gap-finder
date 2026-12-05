// Gap pipeline, part 2: Detect gaps. Plain code, no AI.
// For each cluster, count the distinct non-reopened cases that share it and compare to the threshold.
// Reopened cases do not count; they are the "failed fix". A gap with a failed fix is "contested".
const { connect } = require("./db");
const { GAP_MIN_CASES, GAP_MIN_SHARE } = require("../lib/config");
const { evaluateCluster } = require("../lib/gap");

// Version 1 of every SOP is the SOP as loaded. Approved changes (Stage 4) add later versions.
async function seedVersionOne(client) {
  await client.query(`
    insert into sop_versions (sop_id, version_no, change_note, steps)
    select s.sop_id, 1, 'Original SOP (loaded data)',
           (select jsonb_agg(jsonb_build_object('step_id', x.step_id, 'step_no', x.step_no, 'text', x.text) order by x.step_no)
            from sop_steps x where x.sop_id = s.sop_id)
    from sops s
    on conflict (sop_id, version_no) do nothing`);
}

// Can be called from the web app (runner) or from the command line (bottom of this file).
async function run({ log = console.log } = {}) {
  const client = await connect();
  try {
    await seedVersionOne(client);

    const totals = Object.fromEntries(
      (await client.query("select sop_id, count(*) n from tickets group by sop_id")).rows.map((r) => [r.sop_id, Number(r.n)])
    );
    const clusters = (await client.query("select id, sop_id, label from deviation_clusters order by sop_id, id")).rows;
    if (clusters.length === 0) {
      // No deviations at all is a valid result (every case followed its SOP). Deviations but no clusters means grouping was skipped.
      const deviations = Number((await client.query("select count(*) n from deviations")).rows[0].n);
      if (deviations > 0) throw new Error("No clusters found. Run `npm run group` first.");
      log("No deviations, so no clusters and no gaps.");
      return { clusters: 0, gaps: 0, contested: 0 };
    }

    const members = (
      await client.query(`
        select d.cluster_id, d.ticket_id, k.status
        from deviations d join tickets k using (ticket_id)
        where d.cluster_id is not null and d.dismissed_reason is null`)
    ).rows;

    log(`Detect gaps: threshold is the lower of ${GAP_MIN_CASES} cases or ${GAP_MIN_SHARE * 100}% of the SOP's cases (reopened cases do not count)\n`);
    let gaps = 0;
    let contested = 0;
    for (const c of clusters) {
      const result = evaluateCluster(
        members.filter((m) => m.cluster_id === c.id),
        totals[c.sop_id]
      );
      await client.query(
        "update deviation_clusters set case_count = $1, failed_count = $2, threshold = $3, is_gap = $4, contested = $5 where id = $6",
        [result.workedCases.length, result.failedCases.length, result.threshold, result.isGap, result.contested, c.id]
      );
      if (result.isGap) gaps++;
      if (result.contested) contested++;
      const note = result.isGap ? (result.contested ? "GAP (contested)" : "GAP") : "below threshold";
      log(
        `${c.sop_id}  ${result.workedCases.length}/${result.threshold} cases` +
          (result.failedCases.length ? ` + ${result.failedCases.length} failed fix` : "") +
          `  ${note}  ${c.label}`
      );
    }
    log(`\n${clusters.length} clusters, ${gaps} gaps found (${contested} contested).`);
    return { clusters: clusters.length, gaps, contested };
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  run().catch((err) => {
    console.error("Detect gaps failed:", err.message);
    process.exit(1);
  });
}
