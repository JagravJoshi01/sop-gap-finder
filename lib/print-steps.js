// Prints the original thread next to the extracted case_steps, for a quick quality check.
async function printCaseSteps(client, threadId) {
  const msgs = await client.query(
    "select message_id, author, author_role, text from messages where thread_id = $1 order by seq",
    [threadId]
  );
  const steps = await client.query(
    `select step_order, action, who, amount_or_limit, outcome, source_message_id
     from case_steps where thread_id = $1 order by step_order`,
    [threadId]
  );
  console.log(`\n=== Thread ${threadId} ===`);
  console.log("Original messages:");
  for (const m of msgs.rows) console.log(`  [${m.message_id}] ${m.author || "?"}: ${m.text}`);
  console.log("Extracted case_steps:");
  if (steps.rowCount === 0) console.log("  (none)");
  for (const s of steps.rows) {
    console.log(
      `  ${s.step_order}. ${s.action} | who: ${s.who} | limit: ${s.amount_or_limit ?? "-"} | ${s.outcome} | from ${s.source_message_id ?? "?"}`
    );
  }
}

module.exports = { printCaseSteps };
