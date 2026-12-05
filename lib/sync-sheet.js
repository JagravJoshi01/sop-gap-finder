// Sync tickets from the Google Sheet into the tickets table (insert new, update changed).
// A ticket whose Slack thread is not in the database yet is skipped and reported: sync Slack first.
const { callScript } = require("./google");
const { recordSource } = require("./sources");

const COLUMNS = [
  "ticket_id", "city", "zone", "sop_id", "sop_topic", "opened_at", "closed_at",
  "resolution_minutes", "resolution_summary", "status", "reopen_count", "slack_thread_id",
];

const text = (v) => (v === undefined || v === null || String(v).trim() === "" ? null : String(v).trim());
const whole = (v) => (text(v) === null ? null : Number(v));
const when = (v) => {
  if (text(v) === null) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "invalid" : d.toISOString();
};

// One sheet row in the shape the table stores. Throws a readable message if the row is not valid.
function cleanRow(raw) {
  const r = {
    ticket_id: text(raw.ticket_id),
    city: text(raw.city),
    zone: text(raw.zone),
    sop_id: text(raw.sop_id),
    sop_topic: text(raw.sop_topic),
    opened_at: when(raw.opened_at),
    closed_at: when(raw.closed_at),
    resolution_minutes: whole(raw.resolution_minutes),
    resolution_summary: text(raw.resolution_summary),
    status: text(raw.status),
    reopen_count: whole(raw.reopen_count) ?? 0,
    slack_thread_id: text(raw.slack_thread_id),
  };
  if (!r.ticket_id) throw new Error("a row has no ticket_id");
  if (!r.sop_id) throw new Error(`${r.ticket_id}: sop_id is empty`);
  if (!["closed", "reopened"].includes(r.status)) throw new Error(`${r.ticket_id}: status must be closed or reopened`);
  if (r.resolution_minutes !== null && Number.isNaN(r.resolution_minutes)) throw new Error(`${r.ticket_id}: resolution_minutes is not a number`);
  if (r.opened_at === "invalid" || r.closed_at === "invalid") throw new Error(`${r.ticket_id}: opened_at or closed_at is not a valid date`);
  return r;
}

function sameValues(row, existing) {
  const normal = (v) => (v instanceof Date ? v.toISOString() : v ?? null);
  return COLUMNS.every((c) => (row[c] ?? null) === normal(existing[c]));
}

async function syncSheet(client) {
  try {
    const { tickets } = await callScript("tickets");
    const sops = new Set((await client.query("select sop_id from sops")).rows.map((r) => r.sop_id));
    const threads = new Set((await client.query("select thread_id from threads")).rows.map((r) => r.thread_id));
    const existing = new Map((await client.query("select * from tickets")).rows.map((r) => [r.ticket_id, r]));
    const counts = { rows: tickets.length, new: 0, updated: 0, unchanged: 0, skipped: 0 };
    const skipped = [];

    for (const raw of tickets) {
      let row;
      try {
        row = cleanRow(raw);
        if (!sops.has(row.sop_id)) throw new Error(`${row.ticket_id}: unknown SOP ${row.sop_id}`);
        if (row.slack_thread_id && !threads.has(row.slack_thread_id)) throw new Error(`${row.ticket_id}: Slack thread ${row.slack_thread_id} is not synced yet`);
      } catch (err) {
        counts.skipped++;
        skipped.push(err.message);
        continue;
      }
      const have = existing.get(row.ticket_id);
      if (have && sameValues(row, have)) {
        counts.unchanged++;
        continue;
      }
      await client.query(
        `insert into tickets (${COLUMNS.join(", ")}) values (${COLUMNS.map((_, i) => `$${i + 1}`).join(", ")})
         on conflict (ticket_id) do update set ${COLUMNS.slice(1).map((c) => `${c} = excluded.${c}`).join(", ")}`,
        COLUMNS.map((c) => row[c])
      );
      if (have) counts.updated++;
      else counts.new++;
    }

    const message = `${counts.new} new, ${counts.updated} updated, ${counts.unchanged} unchanged${counts.skipped ? `, ${counts.skipped} skipped (${skipped.slice(0, 3).join("; ")}${skipped.length > 3 ? "..." : ""})` : ""}.`;
    await recordSource(client, "sheet", { status: "ok", message, counts });
    return { counts, skipped, message };
  } catch (err) {
    await recordSource(client, "sheet", { status: "failed", error: err.message });
    throw err;
  }
}

module.exports = { syncSheet, cleanRow };
