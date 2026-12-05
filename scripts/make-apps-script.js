// Builds google/Code.gs: the Apps Script that creates the SOP docs and the tickets sheet, and serves them to the app.
// It embeds the current SOPs and tickets, so run it on the ORIGINAL data (no approved drafts).
// A random token is saved in .env as GOOGLE_SCRIPT_TOKEN and written into the script. Neither is printed.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { connect } = require("./db");

const ROOT = path.join(__dirname, "..");
const COLUMNS = [
  "ticket_id", "city", "zone", "sop_id", "sop_topic", "opened_at", "closed_at",
  "resolution_minutes", "resolution_summary", "status", "reopen_count", "slack_thread_id",
];

function setEnvVar(name, value) {
  const file = path.join(ROOT, ".env");
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter((l, i, all) => l !== "" || i < all.length - 1);
  const i = lines.findIndex((l) => l.startsWith(name + "="));
  if (i >= 0) lines[i] = `${name}=${value}`;
  else lines.push(`${name}=${value}`);
  fs.writeFileSync(file, lines.join("\n").replace(/\n*$/, "\n"));
}

function currentToken() {
  const env = fs.readFileSync(path.join(ROOT, ".env"), "utf8");
  const m = /^GOOGLE_SCRIPT_TOKEN=(.+)$/m.exec(env);
  return m ? m[1].trim() : null;
}

async function main() {
  const client = await connect();
  try {
    const approvals = await client.query("select count(*) n from sop_versions where version_no > 1");
    if (Number(approvals.rows[0].n) > 0) throw new Error("Some SOPs already have approved versions. Restore the original data first (npm run restore -- with-ask).");

    const sops = (await client.query("select sop_id, title, owner, to_char(last_updated, 'YYYY-MM-DD') as last_updated from sops order by sop_id")).rows;
    const steps = (await client.query("select step_id, sop_id, step_no, text from sop_steps order by sop_id, step_no")).rows;
    const tickets = (await client.query(`
      select ticket_id, city, zone, sop_id, sop_topic,
             to_char(opened_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as opened_at,
             to_char(closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as closed_at,
             resolution_minutes, resolution_summary, status, reopen_count, slack_thread_id
      from tickets order by ticket_id`)).rows;

    const data = { columns: COLUMNS, sops: sops.map((s) => ({ ...s, steps: steps.filter((x) => x.sop_id === s.sop_id) })), tickets };
    const token = currentToken() || crypto.randomBytes(24).toString("hex");
    setEnvVar("GOOGLE_SCRIPT_TOKEN", token);

    const template = fs.readFileSync(path.join(ROOT, "google", "Code.template.gs"), "utf8");
    const code = template.replace("__TOKEN__", token).replace("__DATA__", () => JSON.stringify(data));
    fs.writeFileSync(path.join(ROOT, "google", "Code.gs"), code);
    console.log(`Wrote google/Code.gs: ${sops.length} SOPs, ${steps.length} steps, ${tickets.length} tickets.`);
    console.log("Token saved to .env as GOOGLE_SCRIPT_TOKEN (not printed).");
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
