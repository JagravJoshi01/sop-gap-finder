// Approve and reject drafted SOP updates. Server only.
// Approve is one transaction. It locks the proposal and its SOP, so a double click or two
// browser tabs can never apply the same draft twice or give two versions the same number.
const { getPool } = require("./pipeline");
const { callScript, isConfigured } = require("./google");

function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

async function inTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Lock the proposal and make sure it is still pending.
async function lockPendingProposal(client, id) {
  const { rows } = await client.query("select * from sop_proposals where id = $1 for update", [id]);
  if (!rows[0]) throw fail(404, "Draft not found.");
  if (rows[0].status !== "pending") throw fail(409, `This draft was already ${rows[0].status}. Reload the page.`);
  return rows[0];
}

// Apply the change to sop_steps. Returns the id of the step that was changed or added.
async function applyChange(client, p, text) {
  const sopId = p.sop_id;
  const { rows: steps } = await client.query("select step_id, step_no, text from sop_steps where sop_id = $1 order by step_no", [sopId]);
  const target = steps.find((s) => s.step_id === p.sop_step_id);

  if (p.change_type === "insert_after") {
    const afterNo = target ? target.step_no : 0;
    const maxNum = Math.max(0, ...steps.map((s) => Number((/-S(\d+)$/.exec(s.step_id) || [])[1] || 0)));
    const newId = `${sopId}-S${maxNum + 1}`;
    await client.query("update sop_steps set step_no = step_no + 1 where sop_id = $1 and step_no > $2", [sopId, afterNo]);
    await client.query("insert into sop_steps (step_id, sop_id, step_no, text) values ($1, $2, $3, $4)", [newId, sopId, afterNo + 1, text]);
    return newId;
  }

  // modify and replace keep the step id, so the old deviations and clusters still point at it.
  if (!target) throw fail(409, `Step ${p.sop_step_id} no longer exists.`);
  if (target.text !== p.old_step_text) throw fail(409, `Step ${p.sop_step_id} has changed since this draft was written. Run the analysis again.`);
  await client.query("update sop_steps set text = $1 where step_id = $2", [text, p.sop_step_id]);
  return target.step_id;
}

async function approveInDb({ id, text, ackFailedFix }) {
  return inTransaction(async (client) => {
    const p = await lockPendingProposal(client, id);
    if (p.contested && ackFailedFix !== true) throw fail(400, "This gap is contested. Confirm that you have read the failed fix first.");

    const finalText = (text ?? p.new_step_text).trim();
    if (!finalText) throw fail(400, "The step text cannot be empty.");
    const edited = finalText !== p.new_step_text.trim();

    await client.query("select 1 from sops where sop_id = $1 for update", [p.sop_id]); // one approval at a time per SOP
    const changedStepId = await applyChange(client, p, finalText);

    await client.query(
      "update sops set step_count = (select count(*) from sop_steps where sop_id = $1), last_updated = current_date where sop_id = $1",
      [p.sop_id]
    );

    const { rows: [{ next }] } = await client.query("select coalesce(max(version_no), 0) + 1 as next from sop_versions where sop_id = $1", [p.sop_id]);
    const note = `${edited ? "Approved with edits" : "Approved"}: ${p.change_type} ${changedStepId}. ${p.rationale}`;
    await client.query(
      `insert into sop_versions (sop_id, version_no, change_note, proposal_id, steps)
       select $1, $2, $3, $4, jsonb_agg(jsonb_build_object('step_id', step_id, 'step_no', step_no, 'text', text) order by step_no)
       from sop_steps where sop_id = $1`,
      [p.sop_id, next, note, id]
    );

    await client.query("update sop_proposals set status = $1, new_step_text = $2, applied_step_id = $3, reviewed_at = now() where id = $4", [
      edited ? "edited" : "approved",
      finalText,
      changedStepId,
      id,
    ]);
    return { sopId: p.sop_id, versionNo: Number(next), stepId: changedStepId, status: edited ? "edited" : "approved" };
  });
}

const stepLabel = (stepId) => (/S\d+$/.exec(stepId || "") || [])[0];

// Write an approved change into the Google Doc. The database is already updated, so a failure here
// does not undo the approval: it is saved as doc_status "failed" and can be retried.
async function pushToDoc(id) {
  const pool = getPool();
  const { rows } = await pool.query(
    `select p.*, (select version_no from sop_versions v where v.proposal_id = p.id) as version_no
     from sop_proposals p where p.id = $1`,
    [id]
  );
  const p = rows[0];
  if (!p) throw fail(404, "Draft not found.");
  if (!["approved", "edited"].includes(p.status)) throw fail(409, "Only an approved draft can be written to the doc.");
  if (!isConfigured()) return { status: "skipped", message: "Google Docs is not connected, so the doc was not updated." };

  let result;
  try {
    const out = await callScript("applyChange", {
      sop_id: p.sop_id,
      change_type: p.change_type,
      step_label: stepLabel(p.applied_step_id),
      after_label: p.change_type === "insert_after" ? stepLabel(p.sop_step_id) : undefined,
      old_text: p.old_step_text,
      new_text: p.new_step_text,
      note: `Version ${p.version_no}: ${p.rationale}`,
    });
    await pool.query("update sop_proposals set doc_status = 'ok', doc_error = null, doc_url = $2 where id = $1", [id, out.url]);
    result = { status: "ok", url: out.url };
  } catch (err) {
    await pool.query("update sop_proposals set doc_status = 'failed', doc_error = $2 where id = $1", [id, err.message]);
    result = { status: "failed", error: err.message };
  }
  return result;
}

async function approveProposal(args) {
  const result = await approveInDb(args);
  result.doc = await pushToDoc(args.id);
  return result;
}

async function rejectProposal({ id, reason }) {
  const why = (reason || "").trim();
  if (!why) throw fail(400, "A reason is required to reject a draft.");
  return inTransaction(async (client) => {
    await lockPendingProposal(client, id);
    await client.query("update sop_proposals set status = 'rejected', reject_reason = $1, reviewed_at = now() where id = $2", [why, id]);
    return { status: "rejected" };
  });
}

// True when a draft was approved after the last analysis, so the results no longer match the SOPs.
async function needsRun() {
  const { rows } = await getPool().query(`
    select exists (
      select 1 from sop_proposals
      where status in ('approved', 'edited')
        and reviewed_at > greatest(
          coalesce((select max(finished_at) from pipeline_runs where status = 'done'), '-infinity'::timestamptz),
          coalesce((select max(created_at) from sop_proposals), '-infinity'::timestamptz))
    ) as needs`);
  return rows[0].needs;
}

module.exports = { approveProposal, rejectProposal, pushToDoc, needsRun };
