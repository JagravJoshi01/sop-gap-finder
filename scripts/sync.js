// Pull the latest from a connection. Usage: npm run sync -- docs | sheet | slack | all
const { connect } = require("./db");
const { runSync } = require("../lib/sync");

async function main() {
  const which = process.argv[2] || "all";
  const sources = which === "all" ? ["docs", "sheet", "slack"] : [which];
  const client = await connect();
  try {
    for (const source of sources) {
      if (which === "all" && source === "slack" && !process.env.SLACK_BOT_TOKEN) {
        console.log("slack: skipped (not connected)");
        continue;
      }
      const result = await runSync(client, source);
      console.log(`${source}: ${result.message}`);
    }
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
