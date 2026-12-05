// Groups deviation rows so that "the same deviation" is counted once per case.
// The AI's free-text pattern_key varies from case to case, so we group by
// SOP step + deviation type instead. If there is no SOP step (for example "added"
// actions), we fall back to the pattern_key so unrelated extras are not lumped together.
// Stage 3 gap detection will use this same function.

function groupKey(d) {
  const step = d.sop_step_id || `none:${d.pattern_key}`;
  return `${d.sop_id}|${step}|${d.type}`;
}

// rows need: sop_id, sop_step_id, type, pattern_key, ticket_id, thread_id, description, status
function groupDeviations(rows) {
  const groups = new Map();
  for (const d of rows) {
    const key = groupKey(d);
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        sop_id: d.sop_id,
        sop_step_id: d.sop_step_id,
        type: d.type,
        cases: new Map(), // ticket_id -> { ticket_id, thread_id, status }
        descriptions: [],
        evidence: [],
        pattern_keys: new Set(),
      });
    }
    const g = groups.get(key);
    g.cases.set(d.ticket_id, { ticket_id: d.ticket_id, thread_id: d.thread_id, status: d.status });
    g.descriptions.push(d.description);
    if (d.evidence) g.evidence.push(d.evidence);
    g.pattern_keys.add(d.pattern_key);
  }
  return [...groups.values()].map((g) => {
    const cases = [...g.cases.values()];
    return {
      ...g,
      cases,
      case_count: cases.length,
      reopened_count: cases.filter((c) => c.status === "reopened").length,
    };
  });
}

module.exports = { groupDeviations };
