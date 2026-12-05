// Checks the Ask answer for the 7 demo questions. Makes no API calls.
// It checks the structure and the sources, not which SOP is "right": there is no answer key in the tool.
// It prints the top result for each question so you can judge it yourself.
const { connect } = require("./db");
const { answerQuestion } = require("../lib/ask");
const { summaryKey, unknownIds } = require("../lib/ask-summary");
const { getAiCache } = require("../lib/cache");

async function main() {
  const db = await connect();
  let failed = false;
  const report = (label, ok, detail) => {
    if (!ok) failed = true;
    console.log(`${ok ? "PASS" : "FAIL"}  ${label}${detail ? "  " + detail : ""}`);
  };
  const exists = async (sql, params) => (await db.query(sql, params)).rowCount > 0;

  try {
    const queries = (await db.query("select query_id, query_text from demo_queries order by query_id")).rows;
    report("7 demo questions loaded", queries.length === 7, `${queries.length}`);

    const saved = [];
    for (const q of queries) {
      console.log(`\n${q.query_id}: ${q.query_text}`);
      const a = await answerQuestion(db, q.query_text);
      if (!a.matched) {
        report(`${q.query_id} finds a SOP`, false, a.notice);
        continue;
      }
      const stepCount = (await db.query("select count(*) n from sop_steps where sop_id = $1", [a.matched.sopId])).rows[0].n;
      report(`${q.query_id} SOP ${a.matched.sopId} with all ${stepCount} current steps`, a.steps.length === Number(stepCount) && a.steps.length > 0);
      report(`${q.query_id} shows 3 closest cases`, a.cases.length === 3, a.cases.map((c) => `${c.threadId}(${c.sopId})`).join(", "));

      let sourcesOk = true;
      for (const c of a.cases) {
        const ticket = await exists("select 1 from tickets where ticket_id = $1 and slack_thread_id = $2", [c.ticketId, c.threadId]);
        const message = !c.message || (await exists("select 1 from messages where message_id = $1 and thread_id = $2 and text = $3", [c.message.messageId, c.threadId, c.message.text]));
        if (!ticket || !message) sourcesOk = false;
      }
      for (const p of a.practice) {
        if (!(await exists("select 1 from sop_proposals where id = $1 and sop_id = $2", [p.proposalId, a.matched.sopId]))) sourcesOk = false;
        for (const t of p.threads) if (!(await exists("select 1 from threads where thread_id = $1", [t]))) sourcesOk = false;
        if (p.contested && !(p.failedFix && p.failedFix.lesson && p.failedFix.threads.length > 0)) sourcesOk = false;
      }
      report(`${q.query_id} every cited ticket, thread, message and proposal exists`, sourcesOk);
      report(`${q.query_id} sources list covers the cases`, a.cases.every((c) => a.sources.threads.includes(c.threadId) && a.sources.tickets.includes(c.ticketId)));
      console.log(`      practice: ${a.practice.map((p) => `${p.stepId} ${p.state}${p.contested ? " (contested)" : ""}, ${p.casesText}`).join(" | ") || "none"}`);

      const hit = await getAiCache(db, "ask", summaryKey(a));
      saved.push(Boolean(hit));
    }

    console.log("");
    const nonsense = await answerQuestion(db, "zxqv blorp");
    report("a question with no matching words gets no SOP (no guess)", nonsense.matched === null && Boolean(nonsense.notice));
    const empty = await answerQuestion(db, "   ").then(() => null, (e) => e);
    report("an empty question is refused", Boolean(empty) && empty.status === 400);

    const fake = unknownIds("Follow SOP-01-S1 and thread A5, see SOP-09 and thread G9.", {
      sources: { sops: ["SOP-01"], threads: ["A5"], tickets: [] },
      steps: [{ step_id: "SOP-01-S1" }],
      practice: [],
      cases: [],
    });
    report("summary check flags an ID that is not in the sources", fake.join(",") === "SOP-09,G9", fake.join(","));

    const n = saved.filter(Boolean).length;
    console.log(`\nSaved AI summaries: ${n} of ${queries.length} demo questions${n < queries.length ? " (run npm run warm-ask for the rest; this is not a failure)" : ""}.`);
  } finally {
    await db.end();
  }
  console.log(failed ? "\nCHECK FAILED" : "\nALL CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
