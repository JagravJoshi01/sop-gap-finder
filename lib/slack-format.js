// Turns an Ask answer (lib/ask.js) into a Slack message. Same content as the Ask page: summary, steps,
// what people actually do, closest cases, sources. No Slack calls here, so it is easy to test.

const SUMMARY_NOTE = {
  quota: "AI summary unavailable: the daily Gemini limit is used up. The answer below comes straight from the SOP and past cases.",
  busy: "AI summary unavailable right now. The answer below comes straight from the SOP and past cases.",
  invalid: "AI summary skipped because it cited something that is not in the sources.",
};

// Slack treats & < > as markup.
const esc = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const section = (text) => ({ type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } });
const context = (text) => ({ type: "context", elements: [{ type: "mrkdwn", text: text.slice(0, 2900) }] });

function practiceText(p) {
  const badge = p.state === "differs" ? ":warning: *Practice differs from the SOP*" : `:white_check_mark: *Already in the SOP (version ${p.versionNo})*`;
  const lines = [`${badge}${p.contested ? "  :rotating_light: *Contested*" : ""}`, `${esc(p.summary)}`, `_Step ${p.stepId} · ${p.casesText} · threads ${p.threads.join(", ")}_`, `*Proposed step:* ${esc(p.newStep)}`];
  if (p.failedFix) lines.push(`:x: *Failed fix* (thread ${p.failedFix.threads.join(", ")}): ${esc(p.failedFix.lesson)}`);
  return lines.join("\n");
}

// `summary` is the result of getSummary (or null when it is not ready yet).
function toSlackMessage(answer, summary) {
  if (!answer.matched) return { text: answer.notice || "No SOP matches that question.", blocks: [section(`:mag: ${esc(answer.notice || "No SOP matches that question.")}`)] };

  const blocks = [section(`*${answer.matched.sopId} · ${esc(answer.matched.title)}*  (version ${answer.matched.version})`)];

  if (summary?.summary) {
    blocks.push(section(`:sparkles: *Summary*\n${esc(summary.summary)}`));
    blocks.push(context(`AI summary (${summary.model}${summary.cached ? ", saved" : ""}). The sections below are the source of truth.`));
  } else if (summary?.reason && SUMMARY_NOTE[summary.reason]) {
    blocks.push(context(SUMMARY_NOTE[summary.reason]));
  }

  blocks.push(section(`*Steps*\n${answer.steps.map((s, i) => `${i + 1}. ${esc(s.text)} _(${s.step_id})_`).join("\n")}`));

  if (answer.practice.length) {
    blocks.push({ type: "divider" });
    blocks.push(section("*What people actually do*"));
    answer.practice.forEach((p) => blocks.push(section(practiceText(p))));
  }

  blocks.push({ type: "divider" });
  const cases = answer.cases.map((c) => {
    const head = `• *${c.threadId}* · ${c.ticketId} · ${c.sopId} · ${esc(c.city)}, ${esc(c.zone)}${c.status === "reopened" ? " · :x: reopened" : ""}`;
    const quote = c.message ? `\n   > “${esc(c.message.text)}” _(${c.message.messageId})_` : "";
    return `${head}\n   ${esc(c.summary)}${quote}`;
  });
  blocks.push(section(`*Closest past cases*\n${cases.join("\n")}`));
  blocks.push(context(`Sources: SOPs ${answer.sources.sops.join(", ")} · threads ${answer.sources.threads.join(", ")} · tickets ${answer.sources.tickets.join(", ")} · demo with fictional mock data`));

  return { text: `${answer.matched.sopId} ${answer.matched.title}: answer from the SOP and past cases`, blocks };
}

module.exports = { toSlackMessage };
