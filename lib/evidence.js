// Evidence is stored as "A5-M02: Approving instant adjustment, 800".
// Split it into the message ID and the quote.
function parseEvidence(text) {
  const match = /^\s*([A-Z]\d+-M\d+)\s*:\s*([\s\S]*)$/.exec(text || "");
  if (!match) return { message_id: null, quote: String(text || "").trim() };
  return { message_id: match[1], quote: match[2].trim() };
}

module.exports = { parseEvidence };
