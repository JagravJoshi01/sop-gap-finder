// One entry point for "Sync now": docs, sheet or slack. `client` is a single pg connection.
const { syncDocs } = require("./sync-docs");
const { syncSheet } = require("./sync-sheet");

async function runSync(client, source) {
  if (source === "docs") return syncDocs(client);
  if (source === "sheet") return syncSheet(client);
  if (source === "slack") {
    if (!process.env.SLACK_BOT_TOKEN) throw Object.assign(new Error("Slack is not connected. Add SLACK_BOT_TOKEN to .env."), { status: 503 });
    return require("./sync-slack").syncSlack(client);
  }
  throw Object.assign(new Error("Unknown source. Use docs, sheet or slack."), { status: 400 });
}

module.exports = { runSync };
