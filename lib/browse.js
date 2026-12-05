// Read-only queries for the SOPs page and the thread page. Server only.
const { getPool } = require("./pipeline");

async function listSops() {
  const pool = getPool();
  const [sops, steps, versions] = await Promise.all([
    pool.query("select sop_id, title, owner, last_updated, step_count from sops order by sop_id"),
    pool.query("select step_id, sop_id, step_no, text from sop_steps order by sop_id, step_no"),
    pool.query("select sop_id, version_no, change_note, proposal_id, steps, created_at from sop_versions order by sop_id, version_no desc"),
  ]);
  return sops.rows.map((s) => ({
    ...s,
    steps: steps.rows.filter((x) => x.sop_id === s.sop_id),
    versions: versions.rows.filter((v) => v.sop_id === s.sop_id),
  }));
}

async function getThread(id) {
  const pool = getPool();
  const thread = (await pool.query("select * from threads where thread_id = $1", [id])).rows[0];
  if (!thread) return null;
  const [messages, ticket, sop] = await Promise.all([
    pool.query("select message_id, seq, posted_at, author, author_role, text from messages where thread_id = $1 order by seq", [id]),
    pool.query("select * from tickets where slack_thread_id = $1", [id]),
    pool.query("select sop_id, title from sops where sop_id = $1", [thread.sop_id]),
  ]);
  return { thread, messages: messages.rows, ticket: ticket.rows[0] || null, sop: sop.rows[0] };
}

module.exports = { listSops, getThread };
