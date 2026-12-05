// Sync SOPs from the Google Docs into sops and sop_steps.
// A step keeps its ID (SOP-01-S1 is the doc line "S1"). Changed text is updated, new lines are added,
// a step that disappeared from a doc is kept (old evidence points at it) and reported.
// If a doc changed, a new SOP version is saved with the note "Edited in the Google Doc".
// `client` is a single pg connection (it runs one transaction per SOP).
const { callScript } = require("./google");
const { recordSource } = require("./sources");

async function syncSop(client, doc) {
  const sopId = doc.sop_id;
  const incoming = doc.steps.map((s, i) => ({ step_id: `${sopId}-${s.label}`, step_no: i + 1, text: s.text }));
  const result = { sopId, changed: [], added: [], missing: [], versioned: false };

  await client.query("begin");
  try {
    const existingSop = (await client.query("select 1 from sops where sop_id = $1", [sopId])).rowCount > 0;
    if (!existingSop) {
      await client.query("insert into sops (sop_id, title, owner, step_count) values ($1, $2, $3, 0)", [sopId, doc.title, doc.owner]);
      result.added.push("(new SOP)");
    }
    await client.query("update sops set title = $2, owner = $3, doc_id = $4, doc_url = $5 where sop_id = $1", [sopId, doc.title, doc.owner, doc.doc_id, doc.doc_url]);

    const current = (await client.query("select step_id, step_no, text from sop_steps where sop_id = $1", [sopId])).rows;
    const byId = new Map(current.map((s) => [s.step_id, s]));
    let order = false;
    for (const s of incoming) {
      const have = byId.get(s.step_id);
      if (!have) {
        await client.query("insert into sop_steps (step_id, sop_id, step_no, text) values ($1, $2, $3, $4)", [s.step_id, sopId, s.step_no, s.text]);
        result.added.push(s.step_id);
      } else {
        if (have.text.trim() !== s.text.trim()) {
          await client.query("update sop_steps set text = $2 where step_id = $1", [s.step_id, s.text]);
          result.changed.push(s.step_id);
        }
        if (have.step_no !== s.step_no) {
          await client.query("update sop_steps set step_no = $2 where step_id = $1", [s.step_id, s.step_no]);
          order = true;
        }
      }
    }
    result.missing = current.filter((c) => !incoming.some((s) => s.step_id === c.step_id)).map((c) => c.step_id);

    if (result.changed.length || result.added.length || order) {
      await client.query("update sops set step_count = (select count(*) from sop_steps where sop_id = $1), last_updated = current_date where sop_id = $1", [sopId]);
      const { rows: [{ next }] } = await client.query("select coalesce(max(version_no), 0) + 1 as next from sop_versions where sop_id = $1", [sopId]);
      const parts = [...result.changed.map((id) => `changed ${id}`), ...result.added.map((id) => `added ${id}`), ...(order ? ["reordered steps"] : [])];
      await client.query(
        `insert into sop_versions (sop_id, version_no, change_note, steps)
         select $1, $2, $3, jsonb_agg(jsonb_build_object('step_id', step_id, 'step_no', step_no, 'text', text) order by step_no)
         from sop_steps where sop_id = $1`,
        [sopId, next, `Edited in the Google Doc: ${parts.join(", ")}`]
      );
      result.versioned = true;
    }
    await client.query("commit");
  } catch (err) {
    await client.query("rollback").catch(() => {});
    throw err;
  }
  return result;
}

async function syncDocs(client) {
  try {
    const { sops } = await callScript("sops");
    // An approved change that did not reach its doc yet would be undone by this sync (the doc is the source of truth).
    // Skip those SOPs until the doc update succeeds.
    const pending = new Set(
      (await client.query("select distinct sop_id from sop_proposals where status in ('approved', 'edited') and coalesce(doc_status, '') <> 'ok'")).rows.map((r) => r.sop_id)
    );
    const results = [];
    const held = [];
    for (const doc of sops) {
      if (pending.has(doc.sop_id)) held.push(doc.sop_id);
      else results.push(await syncSop(client, doc));
    }
    const counts = {
      sops: sops.length,
      steps: sops.reduce((n, d) => n + d.steps.length, 0),
      changed: results.filter((r) => r.versioned).length,
    };
    const edited = results.filter((r) => r.versioned).map((r) => r.sopId);
    const missing = results.filter((r) => r.missing.length).map((r) => `${r.sopId}: ${r.missing.join(", ")}`);
    const base = edited.length ? `${edited.length} SOP(s) edited in Google Docs and saved as a new version: ${edited.join(", ")}` : "All SOPs match the Google Docs. Nothing changed.";
    const message = held.length ? `${base} Skipped ${held.join(", ")}: an approved change has not reached its doc yet (retry the doc update on the Gaps page).` : base;
    await recordSource(client, "docs", { status: "ok", message: missing.length ? `${message}. Steps no longer in a doc (kept): ${missing.join("; ")}` : message, counts });
    return { counts, edited, missing, message };
  } catch (err) {
    await recordSource(client, "docs", { status: "failed", error: err.message });
    throw err;
  }
}

module.exports = { syncDocs };
