// Checks the loaded data and the SOPs. Works with or without approved drafts. Exits with code 1 if anything is wrong.
const { connect } = require("./db");

const EXPECTED = { sops: 16, sop_steps: 54, threads: 26, messages: 105, tickets: 26, demo_queries: 7 };

async function count(client, sql) {
  const res = await client.query(sql);
  return Number(res.rows[0].n);
}

async function main() {
  const client = await connect();
  let failed = false;
  const report = (label, ok, detail) => {
    if (!ok) failed = true;
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + detail : ""}`);
  };

  try {
    // Approved drafts change the SOPs. With none, the original counts must hold. With some,
    // only sop_steps may differ, and only by the number of "insert_after" approvals.
    const approved = (await client.query(
      "select sop_id, change_type from sop_proposals where status in ('approved', 'edited') order by sop_id")).rows;
    const inserted = approved.filter((a) => a.change_type === "insert_after").length;
    const expected = { ...EXPECTED, sop_steps: EXPECTED.sop_steps + inserted };

    if (approved.length === 0) {
      console.log("No approved drafts: expecting the original data.");
    } else {
      console.log(`${approved.length} approved draft(s) found (${approved.length - inserted} changed a step, ${inserted} added a step).`);
      console.log(`Expecting sop_steps = ${EXPECTED.sop_steps} original + ${inserted} added = ${expected.sop_steps}. Other tables are unchanged.`);
    }

    console.log("\nRow counts");
    for (const [table, want] of Object.entries(expected)) {
      const n = await count(client, `select count(*) as n from ${table}`);
      report(`${table}`, n === want, `${n} (expected ${want})`);
    }

    console.log("\nIntegrity checks");
    const orphanSteps = await count(client, "select count(*) n from sop_steps s left join sops p using (sop_id) where p.sop_id is null");
    report("every sop_step has a sop", orphanSteps === 0);

    const orphanMsgs = await count(client, "select count(*) n from messages m left join threads t using (thread_id) where t.thread_id is null");
    report("every message has a thread", orphanMsgs === 0);

    const badTickets = await count(client, "select count(*) n from tickets k left join threads t on t.thread_id = k.slack_thread_id where t.thread_id is null");
    report("every ticket links to a thread", badTickets === 0);

    const sopMismatch = await count(client, "select count(*) n from tickets k join threads t on t.thread_id = k.slack_thread_id where t.sop_id <> k.sop_id");
    report("ticket and thread agree on the SOP", sopMismatch === 0);

    const reopened = await client.query("select ticket_id from tickets where status = 'reopened'");
    report("exactly one reopened ticket", reopened.rowCount === 1, reopened.rows.map((r) => r.ticket_id).join(", "));

    const countMismatch = await count(client, `
      select count(*) n from threads t
      where t.message_count <> (select count(*) from messages m where m.thread_id = t.thread_id)`);
    report("thread message_count matches messages", countMismatch === 0);

    const stepMismatch = await count(client, `
      select count(*) n from sops s
      where s.step_count <> (select count(*) from sop_steps x where x.sop_id = s.sop_id)`);
    report("sop step_count matches sop_steps", stepMismatch === 0);

    // Checks for approvals (they also hold, trivially, when there are none).
    const badOrder = await count(client, `
      select count(*) n from (
        select sop_id from sop_steps group by sop_id
        having min(step_no) <> 1 or max(step_no) <> count(*) or count(distinct step_no) <> count(*)) x`);
    report("step numbers run 1..n with no gaps in every SOP", badOrder === 0);

    const versionMismatch = await client.query(`
      select s.sop_id from sops s
      join lateral (select steps from sop_versions v where v.sop_id = s.sop_id order by version_no desc limit 1) lv on true
      where lv.steps <> (select coalesce(jsonb_agg(jsonb_build_object('step_id', x.step_id, 'step_no', x.step_no, 'text', x.text) order by x.step_no), '[]'::jsonb)
                         from sop_steps x where x.sop_id = s.sop_id)`);
    report("latest saved version equals the current steps", versionMismatch.rowCount === 0, versionMismatch.rows.map((r) => r.sop_id).join(", "));

    const versionCounts = await client.query(`
      select s.sop_id,
             (select count(*) from sop_versions v where v.sop_id = s.sop_id) as versions,
             (select count(*) from sop_proposals p where p.sop_id = s.sop_id and p.status in ('approved', 'edited')) as approvals
      from sops s order by s.sop_id`);
    const wrongVersions = versionCounts.rows.filter((r) => Number(r.versions) !== 1 + Number(r.approvals));
    report("versions = 1 original + 1 per approval, for every SOP", wrongVersions.length === 0, wrongVersions.map((r) => r.sop_id).join(", "));

    const changed = versionCounts.rows.filter((r) => Number(r.approvals) > 0);
    if (changed.length > 0) {
      console.log("\nSOPs changed by approvals");
      for (const r of changed) {
        const steps = await count(client, `select count(*) n from sop_steps where sop_id = '${r.sop_id}'`);
        console.log(`  ${r.sop_id}: ${steps} steps, version ${r.versions}, ${r.approvals} approval(s)`);
      }
    }
  } finally {
    await client.end();
  }

  console.log(failed ? "\nCHECK FAILED" : "\nALL CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
