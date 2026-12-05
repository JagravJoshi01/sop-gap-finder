// Saves the whole database to a JSON file, so it can be put back exactly with `npm run restore`.
//   npm run snapshot            saves to snapshots/latest.json
//   npm run snapshot -- before  saves to snapshots/before.json
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { connect } = require("./db");

// Parents first. Restore deletes in reverse order and inserts in this order.
const TABLES = [
  "sops", "sop_steps", "threads", "messages", "tickets", "demo_queries",
  "pipeline_cache", "ai_cache", "pipeline_runs",
  "case_steps", "deviation_clusters", "deviations", "sop_proposals", "sop_versions",
];

const SNAPSHOT_DIR = path.join(__dirname, "..", "snapshots");

function snapshotPath(name) {
  return path.join(SNAPSHOT_DIR, `${name || "latest"}.json`);
}

// Fingerprint of a table's content, independent of row order.
function fingerprint(rows) {
  const lines = rows.map((r) => JSON.stringify(r)).sort();
  return crypto.createHash("sha1").update(lines.join("\n")).digest("hex");
}

async function readTable(client, table) {
  const res = await client.query(`select coalesce(json_agg(t), '[]'::json) as rows from ${table} t`);
  return res.rows[0].rows;
}

// Returns { counts, hashes } for the live database.
async function describeDatabase(client) {
  const counts = {};
  const hashes = {};
  for (const table of TABLES) {
    const rows = await readTable(client, table);
    counts[table] = rows.length;
    hashes[table] = fingerprint(rows);
  }
  return { counts, hashes };
}

async function main() {
  const name = process.argv[2];
  const client = await connect();
  try {
    const tables = {};
    const counts = {};
    const hashes = {};
    await client.query("begin transaction isolation level repeatable read read only"); // one consistent view
    for (const table of TABLES) {
      tables[table] = await readTable(client, table);
      counts[table] = tables[table].length;
      hashes[table] = fingerprint(tables[table]);
    }
    await client.query("commit");

    fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
    const file = snapshotPath(name);
    fs.writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), counts, hashes, tables }));
    console.log(`Snapshot saved: ${path.relative(process.cwd(), file)}`);
    for (const t of TABLES) console.log(`  ${t.padEnd(18)} ${counts[t]}`);
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}

module.exports = { TABLES, snapshotPath, describeDatabase };
