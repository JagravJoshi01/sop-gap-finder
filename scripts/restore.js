// Puts the database back exactly as saved by `npm run snapshot`.
//   npm run restore            restores snapshots/latest.json
//   npm run restore -- before  restores snapshots/before.json
// It replaces every table in one transaction, so a failure changes nothing.
// Do not run it while an analysis is running on the Pipeline page.
const fs = require("fs");
const { connect } = require("./db");
const { TABLES, snapshotPath, describeDatabase } = require("./snapshot");

async function main() {
  const file = snapshotPath(process.argv[2]);
  if (!fs.existsSync(file)) throw new Error(`No snapshot at ${file}. Run npm run snapshot first.`);
  const snap = JSON.parse(fs.readFileSync(file, "utf8"));

  const client = await connect();
  try {
    const running = await client.query("select 1 from pipeline_runs where status = 'running' limit 1");
    if (running.rowCount > 0) throw new Error("An analysis is marked as running. Wait for it to finish (or let it fail) before restoring.");

    await client.query("begin");
    for (const table of [...TABLES].reverse()) await client.query(`delete from ${table}`);
    for (const table of TABLES) {
      const rows = snap.tables[table];
      if (rows.length === 0) continue;
      await client.query(`insert into ${table} select * from json_populate_recordset(null::${table}, $1::json)`, [JSON.stringify(rows)]);
    }
    // Auto-numbered ids must carry on after the highest restored id.
    const withId = await client.query("select table_name from information_schema.columns where table_schema = 'public' and column_name = 'id'");
    for (const { table_name: table } of withId.rows.filter((r) => TABLES.includes(r.table_name))) {
      const seq = await client.query("select pg_get_serial_sequence($1, 'id') as seq", [table]);
      if (seq.rows[0].seq) await client.query(`select setval($1, coalesce((select max(id) from ${table}), 1), (select count(*) > 0 from ${table}))`, [seq.rows[0].seq]);
    }
    await client.query("commit");

    // Check the result against what the snapshot recorded.
    const now = await describeDatabase(client);
    let ok = true;
    console.log(`Restored from ${file} (saved ${snap.savedAt})`);
    for (const table of TABLES) {
      const same = now.counts[table] === snap.counts[table] && now.hashes[table] === snap.hashes[table];
      if (!same) ok = false;
      console.log(`  ${same ? "PASS" : "FAIL"}  ${table.padEnd(18)} ${now.counts[table]} rows (snapshot ${snap.counts[table]})`);
    }
    console.log(ok ? "\nRESTORE VERIFIED: every table matches the snapshot." : "\nRESTORE MISMATCH");
    process.exit(ok ? 0 : 1);
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    await client.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
