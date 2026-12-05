// The /ask Slack bot. Runs locally and connects out to Slack with Socket Mode, so it needs no public URL.
//   npm run slack-bot      (leave it running while you use /ask in Slack)
const { App } = require("@slack/bolt");
const { getPool } = require("../lib/pipeline");
const { answerQuestion } = require("../lib/ask");
const { getSummary } = require("../lib/ask-summary");
const { toSlackMessage } = require("../lib/slack-format");

const SUMMARY_WAIT_MS = 4000; // answer without the summary if it is not ready by then, then update the message

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const token = process.env.SLACK_BOT_TOKEN;
  const appToken = process.env.SLACK_APP_TOKEN;
  if (!token || !appToken) throw new Error("Add SLACK_BOT_TOKEN and SLACK_APP_TOKEN to .env first.");

  const app = new App({ token, appToken, socketMode: true });

  app.command("/ask", async ({ command, ack, respond }) => {
    await ack(); // Slack wants this within 3 seconds
    const question = (command.text || "").trim();
    if (!question) {
      await respond({ response_type: "ephemeral", text: "Type a question after /ask, for example: /ask a rider says his payout is short, what do we do?" });
      return;
    }
    try {
      const db = getPool();
      const answer = await answerQuestion(db, question);
      const summaryPromise = answer.matched ? getSummary(db, answer) : Promise.resolve(null);
      const early = await Promise.race([summaryPromise, sleep(SUMMARY_WAIT_MS).then(() => null)]);
      await respond({ response_type: "in_channel", ...toSlackMessage(answer, early) });
      if (!early && answer.matched) {
        const late = await summaryPromise; // may be a "reason" if Gemini is busy or out of quota
        await respond({ response_type: "in_channel", replace_original: true, ...toSlackMessage(answer, late) });
      }
    } catch (err) {
      await respond({ response_type: "ephemeral", text: `Could not answer that: ${err.message}` });
    }
  });

  await app.start();
  console.log("SOP Gap Finder bot is running (Socket Mode). Try /ask in Slack. Press Ctrl+C to stop.");
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
