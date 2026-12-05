// Creates the Stage 1 tables from db/schema.sql. Safe to run many times.
const fs = require("fs");
const path = require("path");
const { connect } = require("./db");

async function main() {
  const sql = fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8");
  const client = await connect();
  try {
    await client.query(sql);
    console.log("Tables created (or already present): sops, sop_steps, threads, messages, tickets, demo_queries");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
