// Reads gaps (proposals with their cluster and SOP) for the Gaps page. Server only.
const { getPool } = require("./pipeline");

const GAPS_SQL = `
  select p.id, p.sop_id, s.title as sop_title, p.sop_step_id, p.old_step_text, p.new_step_text,
         p.change_type, p.rationale, p.conditions, p.failed_fix_lesson, p.evidence, p.failed_fix,
         p.ticket_ids, p.contested, p.status, p.reject_reason, p.reviewed_at, p.model,
         p.doc_status, p.doc_error, p.doc_url,
         c.label, c.summary, c.case_count, c.failed_count, c.threshold
  from sop_proposals p
  join sops s on s.sop_id = p.sop_id
  left join deviation_clusters c on c.id = p.cluster_id
  order by p.contested desc, p.sop_id, p.sop_step_id, p.id`;

async function listGaps() {
  const { rows } = await getPool().query(GAPS_SQL);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

module.exports = { listGaps };
