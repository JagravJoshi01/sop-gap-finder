// Prompts and JSON shapes for the two AI steps.
// Bump EXTRACT_VERSION or COMPARE_VERSION when you change a prompt, so cached results are redone.
const EXTRACT_VERSION = "v1";
const COMPARE_VERSION = "v3";

const DEVIATION_TYPES = ["skipped", "replaced", "added", "reordered", "changed_limit"];
const OUTCOMES = ["done", "reversed", "failed"];

// ---------- Extract: thread -> steps actually taken ----------

const EXTRACT_SYSTEM = `You read an internal Slack thread from a food-delivery operations team (rider ops, payouts, fleet, fraud) and list the concrete actions people actually took to resolve the case, in the order they happened.
Rules:
- Only include actions that were actually done or explicitly decided. Do not include questions, chatter, or things that were only suggested and then dropped.
- One step per distinct action. Keep "action" short and in plain words (imperative, e.g. "Approve instant adjustment of Rs 800").
- "who" is the role that did it (e.g. ops agent, finance, team lead, rider), worked out from the message text, author name or author role. Use "unknown" if unclear.
- If an amount (Rs), a time limit, or a count is stated for the action, put it in "amount_or_limit" exactly as written, else null.
- "order" starts at 1 and follows the order of the thread.
- "source_message_id" is the message the step came from.
- If an action later failed or was reversed, still list it, and set "outcome" to "reversed" or "failed". Otherwise use "done".
- Do not invent anything that is not in the thread.`;

const EXTRACT_SCHEMA = {
  type: "OBJECT",
  properties: {
    steps: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          order: { type: "INTEGER" },
          action: { type: "STRING" },
          who: { type: "STRING" },
          amount_or_limit: { type: "STRING", nullable: true },
          outcome: { type: "STRING", enum: OUTCOMES },
          source_message_id: { type: "STRING" },
        },
        required: ["order", "action", "who", "outcome", "source_message_id"],
      },
    },
  },
  required: ["steps"],
};

function buildExtractPrompt(c) {
  const lines = c.messages.map(
    (m) => `[${m.message_id}] ${m.author || "unknown"} (${m.author_role || "role not given"}): ${m.text}`
  );
  return [
    `Thread ${c.thread_id} | city: ${c.city || "n/a"} | zone: ${c.zone || "city-wide"}`,
    `Closure note: ${c.closure_note || "none"}`,
    "Messages:",
    ...lines,
  ].join("\n");
}

// ---------- Compare: case steps vs SOP steps -> deviations ----------

const COMPARE_SYSTEM = `You compare what a team actually did on a case against the written SOP for that kind of case. You get the SOP steps, the original Slack thread, and the steps extracted from that thread.

A Slack thread is a short chat, not a full record of the case. People rarely mention routine steps (attaching a screenshot, telling the rider, closing the ticket). If a routine SOP step is simply not mentioned and nothing in the thread suggests it was bypassed, do not report it. But DO report a deviation whenever the thread shows the team did something different from the SOP, including:
- an extra action the SOP does not have (for example an incentive broadcast, a hold, a pause, an instant payment), even if it looks sensible;
- the case being resolved by a different route than the SOP describes (for example declined or settled directly with no finance ticket, or approved by someone other than the SOP says), which means the SOP steps on the normal route were skipped or replaced;
- a different amount, time or count than the SOP states.

Deviation types (use exactly these):
- skipped: an SOP step was not done, because the thread shows the case went another way or someone bypassed it.
- replaced: a different action was done instead of an SOP step.
- added: an extra action that is not in the SOP at all.
- reordered: SOP steps were done in a different order.
- changed_limit: the same action was done but with a different amount, time limit or count than the SOP states.

Rules:
- Compare meaning, not wording. Do not report a deviation when the case did what the step says. A short approval ("Go", "Approved") counts as approval.
- "evidence" is the message ID plus a short quote (15 words or fewer) from ANY message in the thread that shows the deviation, for example "A5-M02: Approving instant adjustment, 800". Prefer the message where the action was decided. You must give a quote for every deviation.
- "sop_step_id" is the SOP step affected. For "added", use the SOP step it was inserted after, or null if it came before step 1.
- "case_step_orders" lists the case step numbers involved.
- "description" is one plain sentence an ops manager can read, with the numbers.
- "pattern_key" is a short snake_case label for the deviation itself.
- If an action was reversed or failed, still compare it, and say so in the description.
- If the case followed the SOP, return an empty list.`;

const COMPARE_SCHEMA = {
  type: "OBJECT",
  properties: {
    deviations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          type: { type: "STRING", enum: DEVIATION_TYPES },
          sop_step_id: { type: "STRING", nullable: true },
          case_step_orders: { type: "ARRAY", items: { type: "INTEGER" } },
          evidence: { type: "STRING" },
          description: { type: "STRING" },
          pattern_key: { type: "STRING" },
        },
        required: ["type", "case_step_orders", "evidence", "description", "pattern_key"],
      },
    },
  },
  required: ["deviations"],
};

function buildComparePrompt(c, caseSteps) {
  const sop = c.sopSteps.map((s) => `[${s.step_id}] ${s.text}`);
  const thread = c.messages.map((m) => `[${m.message_id}] ${m.author || "unknown"}: ${m.text}`);
  const done = caseSteps.map(
    (s) => `${s.step_order}. ${s.action} | who: ${s.who || "unknown"} | limit: ${s.amount_or_limit || "none"} | outcome: ${s.outcome}`
  );
  return [
    `SOP ${c.sop_id}: ${c.sop_title}`,
    "SOP steps:",
    ...sop,
    "",
    `Case ${c.ticket_id}, original Slack thread ${c.thread_id}:`,
    ...thread,
    "",
    "Steps extracted from that thread:",
    ...done,
  ].join("\n");
}


// ---------- Group: deviations -> clusters by meaning ----------
const GROUP_VERSION = "v4";

const GROUP_SYSTEM = `You group deviations found in real ops cases for ONE SOP, by what the team actually did differently from the SOP.
Two deviations belong in the same cluster when they describe the same practice, even if they were labelled with different types (skipped, replaced, added, changed_limit) or different SOP steps. For example, "sent an incentive broadcast before pulling riders" is the same practice whether one case was labelled "added" and another "replaced".
Rules:
- A cluster describes a practice, not a single case. Do not merge different practices just because they touch the same step.
- Group by the action the team took that the SOP does not describe (for example an incentive broadcast, or an instant payment instead of a ticket), not by how the deviation was labelled and not by what happened afterwards (whether the SOP's later steps were still needed, or the outcome).
- The same action at a different amount, duration or size is the SAME practice. Do not split small and large amounts into separate clusters. Put the range in the summary (for example "Rs 60 to Rs 100 per order" or "Rs 160 to Rs 800").
- STEP 1, SUPPORT CHECK. For EVERY deviation, give a verdict on what the cited message (its full text is shown with the deviation) says about the claimed behaviour:
  - "shows_behaviour": the cited message itself shows the team doing the claimed thing. For a claim that a step was skipped, the message must show the team bypassing that step or taking a route that makes the step impossible.
  - "silent": the cited message does not mention the claimed behaviour, or only shows something else. A message that merely lacks a mention of the step is silent.
  - "contradicts": the message shows the opposite of the claim.
  Silence in a thread is NEVER evidence that a step was skipped. In "reason", quote the exact words from the cited message that show the behaviour, naming the message ID. If you cannot quote such words, the verdict must be "silent".
- STEP 2, GROUPING. Group only the supported deviations. Every supported deviation id must appear in exactly one cluster. Unsupported deviations must not appear in any cluster.
- "label" is a short plain name for the practice. "summary" is one sentence describing it, with the amounts or times the cases used.
- "sop_step_id" is the SOP step this practice mainly changes, or null if it only adds a new step.`;

const GROUP_SCHEMA = {
  type: "OBJECT",
  properties: {
    clusters: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          label: { type: "STRING" },
          summary: { type: "STRING" },
          sop_step_id: { type: "STRING", nullable: true },
          deviation_ids: { type: "ARRAY", items: { type: "INTEGER" } },
        },
        required: ["label", "summary", "deviation_ids"],
      },
    },
    support: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          deviation_id: { type: "INTEGER" },
          verdict: { type: "STRING", enum: ["shows_behaviour", "silent", "contradicts"] },
          reason: { type: "STRING" },
        },
        required: ["deviation_id", "verdict", "reason"],
      },
    },
  },
  required: ["clusters", "support"],
};

function threadText(c) {
  const lines = c.messages.map((m) => `  [${m.message_id}] ${m.author || "unknown"}: ${m.text}`);
  return [`Thread ${c.thread_id} (${c.ticket_id}, ${c.status}):`, ...lines].join("\n");
}

function buildGroupPrompt({ sopId, title, steps, deviations, cases }) {
  // Full text of every cited message, so the support check judges the real message and not just a short quote.
  const messageText = {};
  for (const c of cases) for (const m of c.messages) messageText[m.message_id] = m.text;
  const cited = (evidence) => {
    const id = /^\s*([A-Z]\d+-M\d+)/.exec(evidence || "")?.[1];
    return id && messageText[id] ? `[${id}] "${messageText[id]}"` : "(cited message not found)";
  };
  return [
    `SOP ${sopId}: ${title}`,
    "SOP steps:",
    ...steps.map((st) => `[${st.step_id}] ${st.text}`),
    "",
    "Deviations:",
    ...deviations.map(
      (d) => `[id ${d.id}] case ${d.ticket_id} (thread ${d.thread_id}) | step ${d.sop_step_id || "none"} | ${d.type} | ${d.description} | evidence quote: ${d.evidence} | full cited message: ${cited(d.evidence)}`
    ),
    "",
    "Threads:",
    ...cases.map(threadText),
  ].join("\n");
}

// ---------- Draft: cluster -> new SOP step ----------
const DRAFT_VERSION = "v1";
const CHANGE_TYPES = ["modify", "replace", "insert_after"];

const DRAFT_SYSTEM = `You update an SOP for a food-delivery operations team. A practice has been repeated across several real cases, so the SOP should probably change to match it.
You get the SOP steps, the step affected, the practice, and the Slack threads where it happened.
Rules:
- Write the new SOP step in the same plain, imperative style as the other steps, one or two sentences.
- Include any amount, time or condition the cases agree on (for example the rupee amount and duration). Use only facts that appear in the threads. Do not invent numbers.
- change_type: "modify" rewrites the affected step, "replace" swaps it for a different step, "insert_after" adds a new step after the affected step (or at the start if there is no affected step).
- "conditions" lists the limits or conditions written into the new step, as short phrases.
- If failed-fix cases are given, these are cases where the practice was used and the case was reopened, so it did not work as it was. Explain in "failed_fix_lesson" what went wrong, and make the new step include the limit or condition that would have prevented it, taken from that thread (for example an amount above which another team must review). If there are no failed-fix cases, return an empty string for failed_fix_lesson.
- "rationale" is one or two sentences for the approver: why the SOP should change.`;

const DRAFT_SCHEMA = {
  type: "OBJECT",
  properties: {
    new_step_text: { type: "STRING" },
    change_type: { type: "STRING", enum: CHANGE_TYPES },
    rationale: { type: "STRING" },
    conditions: { type: "ARRAY", items: { type: "STRING" } },
    failed_fix_lesson: { type: "STRING" },
  },
  required: ["new_step_text", "change_type", "rationale", "conditions", "failed_fix_lesson"],
};

function buildDraftPrompt({ sopId, title, steps, affectedStep, cluster, workedCases, failedCases }) {
  return [
    `SOP ${sopId}: ${title}`,
    "SOP steps:",
    ...steps.map((st) => `[${st.step_id}] ${st.text}`),
    "",
    `Affected step: ${affectedStep ? `[${affectedStep.step_id}] ${affectedStep.text}` : "none (the practice adds a new step)"}`,
    `Practice: ${cluster.label}. ${cluster.summary || ""}`,
    "",
    `Cases where the practice was used and the case closed (${workedCases.length}):`,
    ...workedCases.map(threadText),
    "",
    `Failed-fix cases, where the practice was used and the case was REOPENED (${failedCases.length}):`,
    ...(failedCases.length
      ? failedCases.map((c) => threadText(c) + `\n  Reopened ${c.reopen_count} time(s). Resolution summary: ${c.resolution_summary}`)
      : ["none"]),
  ].join("\n");
}

module.exports = {
  EXTRACT_VERSION, COMPARE_VERSION, DEVIATION_TYPES, OUTCOMES,
  EXTRACT_SYSTEM, EXTRACT_SCHEMA, buildExtractPrompt,
  COMPARE_SYSTEM, COMPARE_SCHEMA, buildComparePrompt,
  GROUP_VERSION, GROUP_SYSTEM, GROUP_SCHEMA, buildGroupPrompt,
  DRAFT_VERSION, CHANGE_TYPES, DRAFT_SYSTEM, DRAFT_SCHEMA, buildDraftPrompt,
  threadText,
};
