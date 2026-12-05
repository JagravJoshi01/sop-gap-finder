// Loads sop-gap-finder-tables.xlsx into Supabase Postgres.
// Re-runnable: upserts on primary key. Use --reset to empty the tables first.
const path = require("path");
const XLSX = require("xlsx");
const { connect } = require("./db");

const EXCEL_FILE = path.join(__dirname, "..", "sop-gap-finder-tables.xlsx");

// Load order matters (parents before children). Reset deletes in reverse.
const TABLES = [
  { name: "sops", key: "sop_id", expected: 16,
    columns: ["sop_id", "title", "owner", "last_updated", "step_count"] },
  { name: "sop_steps", key: "step_id", expected: 54,
    columns: ["step_id", "sop_id", "step_no", "text"] },
  { name: "threads", key: "thread_id", expected: 26,
    columns: ["thread_id", "sop_id", "channel", "city", "zone", "thread_date", "opened_at", "closed_at", "message_count", "closure_note"] },
  { name: "messages", key: "message_id", expected: 105,
    columns: ["message_id", "thread_id", "seq", "posted_at", "author", "author_role", "text"] },
  { name: "tickets", key: "ticket_id", expected: 26,
    columns: ["ticket_id", "city", "zone", "sop_id", "sop_topic", "opened_at", "closed_at", "resolution_minutes", "resolution_summary", "status", "reopen_count", "slack_thread_id"] },
  { name: "demo_queries", key: "query_id", expected: 7,
    columns: ["query_id", "query_text"] },
];

// Blank cells become null; Excel date numbers become ISO strings; the rest pass through.
function clean(value) {
  if (value === undefined || value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value.trim() === "" ? null : value;
  return value;
}

function readSheet(workbook, table) {
  const sheet = workbook.Sheets[table.name];
  if (!sheet) throw new Error(`Sheet "${table.name}" is missing from the Excel file.`);
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: null, raw: true, cellDates: true });
  const found = Object.keys(rows[0] || {});
  const missing = table.columns.filter((c) => !found.includes(c));
  if (missing.length) throw new Error(`Sheet "${table.name}" is missing columns: ${missing.join(", ")}`);
  if (rows.length !== table.expected) {
    throw new Error(`Sheet "${table.name}" has ${rows.length} rows, expected ${table.expected}.`);
  }
  return rows.map((row) => table.columns.map((c) => clean(row[c])));
}

async function upsertTable(client, table, rows) {
  const cols = table.columns;
  const updates = cols.filter((c) => c !== table.key).map((c) => `${c} = excluded.${c}`).join(", ");
  const sql =
    `insert into ${table.name} (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")}) ` +
    `on conflict (${table.key}) do update set ${updates}`;
  for (const row of rows) await client.query(sql, row);
}

// Can be called from the web app (Reset data button) or from the command line (bottom of this file).
// reset: true empties all tables first (including analysis results, proposals and versions).
async function run({ reset = false, log = console.log } = {}) {
  const workbook = XLSX.readFile(EXCEL_FILE, { cellDates: true });

  // Read and validate everything before touching the database.
  const data = TABLES.map((t) => ({ table: t, rows: readSheet(workbook, t) }));

  const client = await connect();
  try {
    await client.query("begin");
    if (reset) {
      // Later-stage tables first, because they reference the tables below. Skip any that do not exist yet.
      for (const name of ["sop_versions", "sop_proposals", "deviations", "deviation_clusters", "case_steps", "pipeline_cache", "ai_cache"]) {
        const exists = await client.query("select to_regclass($1) as t", [name]);
        if (exists.rows[0].t) await client.query(`delete from ${name}`);
      }
      for (const { table } of [...data].reverse()) await client.query(`delete from ${table.name}`);
      log("Reset: cleared all six tables.");
    }
    for (const { table, rows } of data) {
      await upsertTable(client, table, rows);
      log(`Loaded ${table.name}: ${rows.length} rows`);
    }
    await client.query("commit");
    return { reset, tables: data.map(({ table, rows }) => ({ table: table.name, rows: rows.length })) };
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    await client.end();
  }
}

module.exports = { run };

if (require.main === module) {
  run({ reset: process.argv.includes("--reset") }).catch((err) => {
    console.error("Load failed:", err.message);
    process.exit(1);
  });
}
