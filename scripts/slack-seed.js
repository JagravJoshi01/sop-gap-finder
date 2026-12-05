// Posts the 26 demo threads (105 messages) into a Slack channel, once. Takes about 2 to 3 minutes.
//   npm run slack-seed
// The channel is SLACK_CHANNEL from .env (default rider-ops). It must exist, as a public channel.
const { WebClient } = require("@slack/web-api");
const { connect } = require("./db");
const { seedThreads } = require("../lib/slack-seed");

async function main() {
  if (!process.env.SLACK_BOT_TOKEN) throw new Error("Add SLACK_BOT_TOKEN to .env first.");
  const channelName = process.env.SLACK_CHANNEL || "rider-ops";
  const db = await connect();
  try {
    const result = await seedThreads(db, new WebClient(process.env.SLACK_BOT_TOKEN), { channelName });
    console.log(`Done in #${result.channel}: ${result.threads} threads and ${result.messages} messages posted, ${result.skipped} threads were already there.`);
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
