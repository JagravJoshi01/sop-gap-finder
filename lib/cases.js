// Step 1 of the pipeline: Link.
// Joins each ticket with its Slack thread, the thread's messages and the SOP's steps.

async function loadCases(client) {
  const tickets = await client.query(`
    select k.ticket_id, k.sop_id, k.status, k.reopen_count, k.resolution_summary,
           t.thread_id, t.city, t.zone, t.closure_note,
           s.title as sop_title
    from tickets k
    join threads t on t.thread_id = k.slack_thread_id
    join sops s on s.sop_id = k.sop_id
    order by k.ticket_id`);

  const messages = await client.query(
    "select message_id, thread_id, author, author_role, text from messages order by thread_id, seq"
  );
  const steps = await client.query(
    "select step_id, sop_id, step_no, text from sop_steps order by sop_id, step_no"
  );

  const messagesByThread = groupBy(messages.rows, "thread_id");
  const stepsBySop = groupBy(steps.rows, "sop_id");

  return tickets.rows.map((row) => ({
    ...row,
    messages: messagesByThread[row.thread_id] || [],
    sopSteps: stepsBySop[row.sop_id] || [],
  }));
}

function groupBy(rows, key) {
  const out = {};
  for (const row of rows) (out[row[key]] ||= []).push(row);
  return out;
}

module.exports = { loadCases };
