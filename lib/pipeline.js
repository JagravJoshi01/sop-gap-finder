// The pipeline runner and status for the web app. Server side only.
//
// Run analysis runs the stages in order: load (check), extract, compare, group, gaps, draft.
// Each stage calls the same code as the command-line scripts (scripts/*.js).
//
// Caching: by default every AI step reuses saved answers, so an unchanged re-run makes no API calls.
// "Fresh AI run" first deletes the saved answers and analysis results, so every step calls Gemini again.
// Only one run can be active at a time.
const { connect } = require("../scripts/db");
const { EXTRACT_MODEL, COMPARE_MODEL, GROUP_MODEL, DRAFT_MODEL, GAP_MIN_CASES, GAP_MIN_SHARE } = require("./config");

const STAGES = [
  { key: "load", title: "Load" },
  { key: "extract", title: "Extract" },
  { key: "compare", title: "Compare" },
  { key: "group", title: "Group" },
  { key: "gaps", title: "Gaps" },
  { key: "draft", title: "Draft" },
];

// Kept on globalThis so the dev server reloading this file does not lose track of a running analysis.
const state = (globalThis.__sopPipeline ||= { running: false, runId: null, lastLine: "" });

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

// ---------- Stages ----------

// Load stage: the data was loaded by `npm run load`. Here we only check it is all there.
async function verifyLoad() {
  const client = await connect();
  try {
    const res = await client.query(`
      select (select count(*) from sops) sops, (select count(*) from threads) threads,
             (select count(*) from tickets) tickets, (select count(*) from messages) messages,
             (select count(*) from tickets k left join threads t on t.thread_id = k.slack_thread_id where t.thread_id is null) unlinked`);
    const r = res.rows[0];
    if (Number(r.sops) === 0 || Number(r.threads) === 0 || Number(r.tickets) === 0 || Number(r.messages) === 0) {
      throw new Error("The data is not loaded. Click Reset data, or run `npm run load`.");
    }
    if (Number(r.unlinked) > 0) throw new Error(`${r.unlinked} tickets are not linked to a thread.`);
    return { sops: Number(r.sops), threads: Number(r.threads), tickets: Number(r.tickets) };
  } finally {
    await client.end();
  }
}

const RUNNERS = {
  load: () => verifyLoad(),
  extract: ({ log }) => require("../scripts/extract").run({ log }),
  compare: ({ log }) => require("../scripts/compare").run({ log }),
  group: ({ log }) => require("../scripts/group").run({ log }),
  gaps: ({ log }) => require("../scripts/detect-gaps").run({ log }),
  draft: ({ log }) => require("../scripts/draft").run({ log }),
};

// Fresh run: delete saved AI answers and analysis results. Approved and rejected proposals and all versions stay.
async function clearForFreshRun() {
  const client = await connect();
  try {
    await client.query("begin");
    for (const sql of [
      "delete from sop_proposals where status = 'pending'",
      "delete from deviations",
      "delete from deviation_clusters",
      "delete from case_steps",
      "delete from pipeline_cache",
      "delete from ai_cache where stage <> 'ask'",
    ]) {
      await client.query(sql);
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    await client.end();
  }
}

// ---------- Running ----------

async function saveRun(runId, patch) {
  const client = await connect();
  try {
    await client.query(
      `update pipeline_runs set status = coalesce($2::text, status), current_stage = $3::text, stages = $4::jsonb, error = $5::text,
         finished_at = case when $2::text in ('done', 'failed') then now() else finished_at end
       where id = $1`,
      [runId, patch.status ?? null, patch.currentStage ?? null, JSON.stringify(patch.stages), patch.error ?? null]
    );
  } finally {
    await client.end();
  }
}

async function executeRun(runId, fresh) {
  const stages = Object.fromEntries(STAGES.map((s) => [s.key, { status: "waiting" }]));
  const log = (text) => {
    const last = String(text).split("\n").map((l) => l.trim()).filter(Boolean).pop();
    if (last) state.lastLine = last;
  };
  try {
    if (fresh) await clearForFreshRun();
    for (const stage of STAGES) {
      stages[stage.key] = { status: "running", startedAt: new Date().toISOString() };
      state.lastLine = "";
      await saveRun(runId, { currentStage: stage.key, stages });
      try {
        const summary = await RUNNERS[stage.key]({ log });
        stages[stage.key] = { ...stages[stage.key], status: "done", summary, finishedAt: new Date().toISOString() };
      } catch (err) {
        stages[stage.key] = { ...stages[stage.key], status: "failed", error: err.message, finishedAt: new Date().toISOString() };
        await saveRun(runId, { status: "failed", currentStage: stage.key, stages, error: `${stage.title}: ${err.message}` });
        return;
      }
    }
    await saveRun(runId, { status: "done", currentStage: null, stages });
  } catch (err) {
    // For example the fresh-run clean-up failed, or the status could not be saved.
    await saveRun(runId, { status: "failed", currentStage: null, stages, error: err.message }).catch(() => {});
  } finally {
    state.running = false;
    state.lastLine = "";
  }
}

async function startRun({ fresh = false } = {}) {
  if (state.running) throw httpError(409, "An analysis is already running.");
  state.running = true;
  let runId;
  const client = await connect().catch((err) => {
    state.running = false;
    throw err;
  });
  try {
    // A row still marked running while nothing runs here means the server restarted mid-run.
    await client.query("update pipeline_runs set status = 'failed', error = 'Interrupted (server restarted)', finished_at = now() where status = 'running'");
    const stages = Object.fromEntries(STAGES.map((s) => [s.key, { status: "waiting" }]));
    const res = await client.query("insert into pipeline_runs (fresh, stages) values ($1, $2) returning id", [fresh, JSON.stringify(stages)]);
    runId = Number(res.rows[0].id);
  } catch (err) {
    state.running = false;
    throw err;
  } finally {
    await client.end();
  }
  state.runId = runId;
  executeRun(runId, fresh); // runs in the background; it handles its own errors
  return runId;
}

// Empties everything and loads the Excel data again.
async function resetData() {
  if (state.running) throw httpError(409, "An analysis is running. Wait for it to finish.");
  state.running = true;
  try {
    await require("../scripts/load-data").run({ reset: true, log: () => {} });
    const client = await connect();
    try {
      await client.query("delete from pipeline_runs");
    } finally {
      await client.end();
    }
  } finally {
    state.running = false;
  }
}

// ---------- Status (what the pipeline page shows) ----------

// One shared connection pool for the web app, so each status request does not open a new connection.
function getPool() {
  if (!globalThis.__sopPool) {
    const { Pool } = require("pg");
    globalThis.__sopPool = new Pool({
      connectionString: process.env.SUPABASE_DB_URL,
      ssl: { rejectUnauthorized: false },
      max: process.env.HOSTED ? 2 : 4, // keep the hosted app within the pooler limit
    });
    globalThis.__sopPool.on("error", () => {}); // an idle connection dropping is not fatal; the pool reconnects
  }
  return globalThis.__sopPool;
}

// All the counts in one query, so a status request needs one round trip for counts and one for the latest run.
const COUNTS_SQL = `
  select
    (select count(*) from sops) as sops,
    (select count(*) from sop_steps) as steps,
    (select count(*) from threads) as threads,
    (select count(*) from messages) as messages,
    (select count(*) from tickets) as tickets,
    (select count(*) from tickets where status = 'reopened') as reopened,
    (select count(*) from case_steps) as extract_steps,
    (select count(distinct thread_id) from case_steps) as extract_threads,
    (select array_remove(array_agg(distinct model), null) from case_steps) as extract_models,
    (select count(*) from deviations) as deviations,
    (select count(distinct ticket_id) from deviations) as deviation_cases,
    (select array_remove(array_agg(distinct model), null) from deviations) as compare_models,
    (select count(*) from deviation_clusters) as clusters,
    (select count(*) from deviations where dismissed_reason is not null) as dismissed,
    (select count(*) from deviation_clusters where is_gap) as gaps,
    (select count(*) from deviation_clusters where is_gap and contested) as contested,
    (select count(*) from deviation_clusters where not is_gap) as below,
    (select count(*) from sop_proposals) as drafts,
    (select count(*) from sop_proposals where status = 'pending') as pending,
    (select count(*) from sop_proposals where status in ('approved', 'edited')) as approved,
    (select count(*) from sop_proposals where status = 'rejected') as rejected`;

// Gemini errors are long and full of links. Show a short version on the page.
function shortError(message) {
  if (!message) return message;
  const wait = /would need to wait (\d+)s/.exec(message);
  const hours = wait ? Math.floor(Number(wait[1]) / 3600) : 0;
  const minutes = wait ? Math.round((Number(wait[1]) % 3600) / 60) : 0;
  const retry = wait ? ` Retry in about ${hours ? `${hours}h ` : ""}${minutes}m.` : "";
  if (/HTTP 503/.test(message)) return "Gemini is overloaded (HTTP 503). Try again in a few minutes.";
  if (/HTTP 429|rate limit|quota/i.test(message)) return `Gemini free-tier limit reached (HTTP 429), the daily quota is used up.${retry}`;
  return message.length > 300 ? `${message.slice(0, 300)}...` : message;
}

async function getStatus() {
  const pool = getPool();
  const [countsRes, runRes] = await Promise.all([
    pool.query(COUNTS_SQL),
    pool.query("select * from pipeline_runs order by id desc limit 1"),
  ]);
  const c = countsRes.rows[0];
  let run = runRes.rows[0] || null;

  // A row still marked running while nothing runs here means the server restarted mid-run.
  if (run && run.status === "running" && !state.running) {
    await pool.query("update pipeline_runs set status = 'failed', error = 'Interrupted (server restarted)', finished_at = now() where id = $1", [run.id]);
    run = (await pool.query("select * from pipeline_runs where id = $1", [run.id])).rows[0];
  }

  const n = (v) => Number(v);
  const boxes = {
    load: {
      main: `${n(c.sops)} SOPs, ${n(c.threads)} threads`,
      details: [`${n(c.steps)} SOP steps, ${n(c.messages)} messages`, `${n(c.tickets)} tickets (${n(c.reopened)} reopened)`],
      has: n(c.sops) > 0,
    },
    extract: {
      main: `${n(c.extract_threads)} of ${n(c.threads)} threads read`,
      details: [`${n(c.extract_steps)} actions extracted`],
      model: (c.extract_models || []).join(" + ") || EXTRACT_MODEL,
      has: n(c.extract_steps) > 0,
    },
    compare: {
      main: `${n(c.deviations)} deviations found`,
      details: [`in ${n(c.deviation_cases)} of ${n(c.tickets)} cases`],
      model: (c.compare_models || []).join(" + ") || COMPARE_MODEL,
      has: n(c.deviations) > 0,
    },
    group: {
      main: `${n(c.clusters)} clusters`,
      details: [`${n(c.dismissed)} deviations dismissed (quote did not support the claim)`],
      model: GROUP_MODEL,
      has: n(c.clusters) > 0,
    },
    gaps: {
      main: `${n(c.gaps)} gaps found`,
      details: [
        `${n(c.contested)} contested, ${n(c.below)} clusters below threshold`,
        `threshold: lower of ${GAP_MIN_CASES} cases or ${Math.round(GAP_MIN_SHARE * 100)}% of the SOP's cases`,
      ],
      has: n(c.clusters) > 0,
    },
    draft: {
      main: `${n(c.drafts)} drafts`,
      details: [`${n(c.pending)} pending, ${n(c.approved)} approved, ${n(c.rejected)} rejected`],
      model: DRAFT_MODEL,
      has: n(c.drafts) > 0,
    },
  };

  // While a run is active, or when it failed at a stage, show the run's stage status. Otherwise, show what the data says.
  const stages = STAGES.map((s) => {
    const runStage = run?.stages?.[s.key];
    let status = boxes[s.key].has ? "done" : "empty";
    if (run && (run.status === "running" || runStage?.status === "failed") && runStage) status = runStage.status;
    return {
      key: s.key,
      title: s.title,
      status,
      main: boxes[s.key].main,
      details: boxes[s.key].details,
      model: boxes[s.key].model || null,
      error: runStage?.status === "failed" ? shortError(runStage.error) : null,
    };
  });

  return {
    running: state.running,
    progress: state.running ? state.lastLine : "",
    run: run && {
      id: n(run.id),
      status: run.status,
      fresh: run.fresh,
      currentStage: run.current_stage,
      error: shortError(run.error),
      startedAt: run.started_at,
      finishedAt: run.finished_at,
    },
    stages,
  };
}

module.exports = { STAGES, startRun, resetData, getStatus, getPool };
