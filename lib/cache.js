// Small helpers so a re-run does not call the API again for unchanged input.
const crypto = require("crypto");

function hashOf(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

async function isCached(client, stage, ticketId, hash) {
  const res = await client.query(
    "select 1 from pipeline_cache where stage = $1 and ticket_id = $2 and input_hash = $3",
    [stage, ticketId, hash]
  );
  return res.rowCount > 0;
}

async function saveCache(client, stage, ticketId, hash) {
  await client.query(
    `insert into pipeline_cache (stage, ticket_id, input_hash) values ($1, $2, $3)
     on conflict (stage, ticket_id) do update set input_hash = excluded.input_hash, created_at = now()`,
    [stage, ticketId, hash]
  );
}

// Saved AI answers (stage + input hash -> JSON), used by grouping and drafting.
async function getAiCache(client, stage, hash) {
  const res = await client.query("select result from ai_cache where stage = $1 and input_hash = $2", [stage, hash]);
  return res.rowCount ? res.rows[0].result : null;
}

async function saveAiCache(client, stage, hash, result) {
  await client.query(
    `insert into ai_cache (stage, input_hash, result) values ($1, $2, $3)
     on conflict (stage, input_hash) do update set result = excluded.result, created_at = now()`,
    [stage, hash, JSON.stringify(result)]
  );
}

module.exports = { hashOf, isCached, saveCache, getAiCache, saveAiCache };
