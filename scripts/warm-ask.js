// Saves the AI summary for each demo question, so the Ask page shows them instantly with no API call.
// Makes at most one flash-lite call per question that is not saved yet. Stops at the first failure.
const { connect } = require("./db");
const { answerQuestion } = require("../lib/ask");
const { getSummary } = require("../lib/ask-summary");
const { apiCallCount } = require("../lib/gemini");
const { ASK_MODEL } = require("../lib/config");

async function main() {
  const db = await connect();
  try {
    const queries = (await db.query("select query_id, query_text from demo_queries order by query_id")).rows;
    console.log(`Warming ${queries.length} demo questions with ${ASK_MODEL}`);
    for (const q of queries) {
      const answer = await answerQuestion(db, q.query_text);
      const result = await getSummary(db, answer);
      if (!result.summary) throw new Error(`${q.query_id}: no summary (${result.reason}). Stopping.`);
      console.log(`${q.query_id}: ${result.cached ? "already saved" : "saved"}`);
    }
    console.log(`Done. API calls this run: ${apiCallCount()}.`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
