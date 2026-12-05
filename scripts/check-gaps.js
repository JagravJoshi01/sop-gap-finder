// Checks Stage 3 results. Exits with code 1 if anything is wrong.
const { connect } = require("./db");
const { gapThreshold } = require("../lib/config");
const { evaluateCluster } = require("../lib/gap");

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9₹ ]+/g, " ").replace(/\s+/g, " ").trim();

async function main() {
  const client = await connect();
  let failed = false;
  const report = (label, ok, detail) => {
    if (!ok) failed = true;
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + detail : ""}`);
  };

  try {
    // 1. Threshold with the default settings (3 cases, 60%).
    const table = [[1, 1], [2, 2], [5, 3], [6, 3]];
    const bad = table.filter(([n, want]) => gapThreshold(n) !== want);
    report("threshold: 1->1, 2->2, 5->3, 6->3", bad.length === 0, bad.map(([n]) => `${n}->${gapThreshold(n)}`).join(" "));

    // 2. A reopened case never counts toward the threshold.
    const r = evaluateCluster(
      [{ ticket_id: "T1", status: "closed" }, { ticket_id: "T2", status: "closed" }, { ticket_id: "T2", status: "closed" }, { ticket_id: "T3", status: "reopened" }],
      6
    );
    report("a case counts once; reopened case is failed fix, not counted", r.workedCases.length === 2 && r.failedCases.length === 1 && !r.isGap);

    // 3. Stored counts match the data.
    const clusters = (await client.query("select * from deviation_clusters")).rows;
    const members = (await client.query(`
      select d.cluster_id, d.ticket_id, k.status from deviations d join tickets k using (ticket_id)
      where d.cluster_id is not null and d.dismissed_reason is null`)).rows;
    const wrongCounts = clusters.filter((c) => {
      const mine = members.filter((m) => m.cluster_id === c.id);
      const worked = new Set(mine.filter((m) => m.status !== "reopened").map((m) => m.ticket_id)).size;
      const failedN = new Set(mine.filter((m) => m.status === "reopened").map((m) => m.ticket_id)).size;
      return worked !== c.case_count || failedN !== c.failed_count;
    });
    report("cluster case counts match the deviations (reopened excluded)", wrongCounts.length === 0 && clusters.length > 0, `${clusters.length} clusters`);

    // 4. Every deviation is in a cluster or dismissed.
    const loose = Number((await client.query("select count(*) n from deviations where cluster_id is null and dismissed_reason is null")).rows[0].n);
    report("every deviation is in a cluster or dismissed", loose === 0, `${loose} loose`);

    // 5. Every gap has a draft, and the old step text is the real SOP text.
    const gaps = clusters.filter((c) => c.is_gap);
    const proposals = (await client.query("select p.*, s.text as real_text from sop_proposals p left join sop_steps s on s.step_id = p.sop_step_id")).rows;
    const missing = gaps.filter((g) => !proposals.some((p) => p.cluster_id === g.id));
    report("every gap has a draft", missing.length === 0, `${gaps.length} gaps, ${proposals.length} drafts`);
    const badOld = proposals.filter((p) => p.sop_step_id && p.old_step_text !== p.real_text);
    report("old step text matches the SOP", badOld.length === 0);

    // 6. Every evidence quote is a real message from the cited thread.
    const msgs = Object.fromEntries((await client.query("select message_id, thread_id, text from messages")).rows.map((m) => [m.message_id, m]));
    let quotes = 0;
    const badQuotes = [];
    for (const p of proposals) {
      for (const e of p.evidence) {
        quotes++;
        const m = msgs[e.message_id];
        const words = norm(e.quote).split(" ").filter(Boolean);
        const ok = m && m.thread_id === e.thread_id && words.length && words.filter((w) => norm(m.text).includes(w)).length / words.length >= 0.8;
        if (!ok) badQuotes.push(`${e.ticket_id} ${e.message_id}`);
      }
    }
    report("every evidence quote is in its cited message", badQuotes.length === 0, `${quotes} quotes${badQuotes.length ? ", bad: " + badQuotes.join(", ") : ""}`);

    // 7. A contested gap's draft carries the failed-fix case.
    const contestedMissing = proposals.filter((p) => p.contested && (!p.failed_fix || p.failed_fix.length === 0));
    report("contested drafts include the failed-fix case", contestedMissing.length === 0, `${proposals.filter((p) => p.contested).length} contested`);

    // 8. Version 1 exists for every SOP.
    const v1 = Number((await client.query("select count(*) n from sop_versions where version_no = 1")).rows[0].n);
    report("sop_versions has version 1 for all 16 SOPs", v1 === 16, `${v1}`);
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
