// Prints extracted case_steps next to the original thread.
// Usage: npm run show-steps -- A5 B2
const { connect } = require("./db");
const { printCaseSteps } = require("../lib/print-steps");

async function main() {
  const ids = process.argv.slice(2);
  if (ids.length === 0) throw new Error("Give one or more thread IDs, e.g. npm run show-steps -- A5 B2");
  const client = await connect();
  try {
    for (const id of ids) await printCaseSteps(client, id);
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
