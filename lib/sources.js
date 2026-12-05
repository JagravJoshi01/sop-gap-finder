// The "Sources" page data: one row per connection, with when it last synced and what it found.

const SOURCES = [
  { key: "docs", title: "Google Docs (SOPs)", what: "One doc per SOP" },
  { key: "sheet", title: "Google Sheet (tickets)", what: "One row per ticket" },
  { key: "slack", title: "Slack (threads)", what: "Ops threads in one channel" },
];

async function recordSource(db, source, { status, message, counts, error }) {
  await db.query(
    `insert into sources (source, status, last_synced_at, message, counts, error)
     values ($1, $2, now(), $3, $4, $5)
     on conflict (source) do update set status = $2, last_synced_at = now(), message = $3, counts = $4, error = $5`,
    [source, status, message || null, JSON.stringify(counts || {}), error || null]
  );
}

async function listSources(db) {
  const { rows } = await db.query("select * from sources");
  return SOURCES.map((s) => {
    const row = rows.find((r) => r.source === s.key);
    return {
      ...s,
      status: row?.status || "never",
      lastSyncedAt: row?.last_synced_at || null,
      message: row?.message || null,
      counts: row?.counts || {},
      error: row?.error || null,
    };
  });
}

module.exports = { SOURCES, recordSource, listSources };
