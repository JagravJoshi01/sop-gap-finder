// The Ask answer, built from the database with no AI.
// Finds the SOP that fits the question, its current steps, the 3 closest past cases, and where
// real practice differs from the SOP. Every part carries its SOP, thread and ticket IDs.
// `db` is anything with a pg-style query() (a pool in the web app, a client in scripts).

const CASES_SHOWN = 3;
const OTHER_SOPS_SHOWN = 2;

// Turn a question into an OR search. Postgres drops stop words ("what", "do", "the") itself.
function toTsQuery(question) {
  const words = (String(question).toLowerCase().match(/[a-z0-9]+/g) || []).filter((w) => w.length > 1);
  return [...new Set(words)].join(" | ");
}

const SOP_DOCS_SQL = `
  select s.sop_id, s.title,
         ts_rank(
           setweight(to_tsvector('english', s.title), 'A') ||
           setweight(to_tsvector('english', coalesce((select string_agg(x.text, ' ') from sop_steps x where x.sop_id = s.sop_id), '')), 'B') ||
           setweight(to_tsvector('english', coalesce((select string_agg(distinct t.sop_topic, ' ') from tickets t where t.sop_id = s.sop_id), '')), 'B'),
           to_tsquery('english', $1)) as rank
  from sops s`;

const CASE_DOCS_SQL = `
  select k.ticket_id, k.slack_thread_id as thread_id, k.sop_id, k.status, k.city, k.zone,
         k.resolution_minutes, k.resolution_summary,
         ts_rank(
           setweight(to_tsvector('english', coalesce(k.sop_topic, '') || ' ' || coalesce(k.resolution_summary, '') || ' ' || coalesce(k.zone, '') || ' ' || coalesce(k.city, '')), 'B') ||
           setweight(to_tsvector('english', coalesce((select string_agg(m.text, ' ' order by m.seq) from messages m where m.thread_id = k.slack_thread_id), '')), 'C'),
           to_tsquery('english', $1)) as rank
  from tickets k`;

// SOP score: how well the SOP text matches, plus a share of how well its two best cases match.
function scoreSops(sops, cases) {
  return sops
    .map((s) => {
      const top = cases.filter((c) => c.sop_id === s.sop_id).map((c) => Number(c.rank)).sort((a, b) => b - a).slice(0, 2);
      return { sopId: s.sop_id, title: s.title, score: Number(s.rank) + 0.5 * top.reduce((a, b) => a + b, 0) };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
}

function pickCases(cases, sopId) {
  const byRank = (a, b) => Number(b.rank) - Number(a.rank);
  const own = cases.filter((c) => c.sop_id === sopId).sort(byRank).slice(0, CASES_SHOWN);
  const others = cases.filter((c) => c.sop_id !== sopId && Number(c.rank) > 0).sort(byRank);
  return [...own, ...others].slice(0, CASES_SHOWN);
}

async function bestMessage(db, threadId, tsquery) {
  const { rows } = await db.query(
    `select message_id, author, text from messages where thread_id = $1
     order by ts_rank(to_tsvector('english', text), to_tsquery('english', $2)) desc, seq limit 1`,
    [threadId, tsquery]
  );
  return rows[0] || null;
}

async function loadPractice(db, sopId) {
  const { rows } = await db.query(
    `select p.id, p.sop_step_id, p.status, p.contested, p.old_step_text, p.new_step_text, p.rationale,
            p.failed_fix_lesson, p.evidence, p.failed_fix, c.label, c.summary, c.case_count,
            (select count(*) from tickets t where t.sop_id = p.sop_id) as total_cases,
            (select v.version_no from sop_versions v where v.proposal_id = p.id) as version_no
     from sop_proposals p left join deviation_clusters c on c.id = p.cluster_id
     where p.sop_id = $1 and p.status <> 'rejected'
     order by p.contested desc, p.sop_step_id`,
    [sopId]
  );
  return rows.map((p) => {
    const evidence = p.evidence || [];
    const failed = p.failed_fix || [];
    return {
      proposalId: Number(p.id),
      stepId: p.sop_step_id,
      // pending: practice differs from the SOP. approved or edited: the SOP was already updated.
      state: p.status === "pending" ? "differs" : "updated",
      versionNo: p.version_no,
      contested: p.contested,
      label: p.label,
      summary: p.summary || p.rationale,
      casesText: `${p.case_count} of ${p.total_cases} cases`,
      threads: [...new Set(evidence.map((e) => e.thread_id))],
      oldStep: p.old_step_text,
      newStep: p.new_step_text,
      failedFix: p.contested
        ? { threads: failed.map((f) => f.thread_id), lesson: p.failed_fix_lesson, summaries: failed.map((f) => f.resolution_summary) }
        : null,
    };
  });
}

async function answerQuestion(db, question) {
  const q = String(question || "").trim();
  if (!q) throw Object.assign(new Error("Type a question first."), { status: 400 });
  if (q.length > 500) throw Object.assign(new Error("Please keep the question under 500 characters."), { status: 400 });

  const tsquery = toTsQuery(q);
  const empty = { question: q, matched: null, alsoRelated: [], steps: [], practice: [], cases: [], sources: { sops: [], threads: [], tickets: [] } };
  if (!tsquery) return { ...empty, notice: "No searchable words in that question." };

  const [sopRows, caseRows] = await Promise.all([db.query(SOP_DOCS_SQL, [tsquery]), db.query(CASE_DOCS_SQL, [tsquery])]);
  const ranked = scoreSops(sopRows.rows, caseRows.rows);
  if (ranked.length === 0) return { ...empty, notice: "No SOP matches that question. Try other words, for example the topic or the zone." };

  const best = ranked[0];
  const steps = (await db.query("select step_id, step_no, text from sop_steps where sop_id = $1 order by step_no", [best.sopId])).rows;
  const version = (await db.query("select max(version_no) as v from sop_versions where sop_id = $1", [best.sopId])).rows[0].v || 1;
  const practice = await loadPractice(db, best.sopId);

  const picked = pickCases(caseRows.rows, best.sopId);
  const cases = [];
  for (const c of picked) {
    const msg = await bestMessage(db, c.thread_id, tsquery);
    cases.push({
      ticketId: c.ticket_id,
      threadId: c.thread_id,
      sopId: c.sop_id,
      status: c.status,
      city: c.city,
      zone: c.zone,
      minutes: c.resolution_minutes,
      summary: c.resolution_summary,
      message: msg && { messageId: msg.message_id, author: msg.author, text: msg.text },
    });
  }

  const sources = {
    sops: [...new Set([best.sopId, ...cases.map((c) => c.sopId)])],
    threads: [...new Set([...cases.map((c) => c.threadId), ...practice.flatMap((p) => p.threads), ...practice.flatMap((p) => p.failedFix?.threads || [])])],
    tickets: cases.map((c) => c.ticketId),
  };

  return {
    question: q,
    matched: { sopId: best.sopId, title: best.title, version: Number(version) },
    alsoRelated: ranked.slice(1, 1 + OTHER_SOPS_SHOWN).map((s) => ({ sopId: s.sopId, title: s.title })),
    steps,
    practice,
    cases,
    sources,
    notice: null,
  };
}

module.exports = { answerQuestion };
