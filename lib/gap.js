// Gap detection rules. Plain code, no AI, so it is easy to read and test.
const { gapThreshold } = require("./config");

// members: one entry per deviation in the cluster: { ticket_id, status }
// totalCasesInSop: all tickets for that SOP, reopened ones included.
//
// - A case counts once, however many deviations it has in the cluster.
// - Closed cases count toward the threshold.
// - Reopened cases do NOT count. They are "failed fix" evidence.
// - A gap that has a failed fix is "contested".
function evaluateCluster(members, totalCasesInSop) {
  const statusByTicket = new Map();
  for (const m of members) statusByTicket.set(m.ticket_id, m.status);

  const workedCases = [];
  const failedCases = [];
  for (const [ticketId, status] of statusByTicket) {
    (status === "reopened" ? failedCases : workedCases).push(ticketId);
  }
  const threshold = gapThreshold(totalCasesInSop);
  const isGap = workedCases.length >= threshold;
  return { workedCases, failedCases, threshold, isGap, contested: isGap && failedCases.length > 0 };
}

module.exports = { evaluateCluster };
