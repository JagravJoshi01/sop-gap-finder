import DocStatus from "./DocStatus";

const CHANGE_LABEL = { modify: "Modify step", replace: "Replace step", insert_after: "Insert new step after" };

function Quote({ q }) {
  return (
    <div className={`quote ${q.status === "reopened" ? "reopened" : ""}`}>
      “{q.quote}”
      <div className="src">
        <a href={`/threads/${q.thread_id}#${q.message_id}`}>{q.thread_id}</a> · {q.message_id} · {q.ticket_id}
        {q.types.map((t) => (
          <span className="tag" key={t}>{t}</span>
        ))}
        {q.status === "reopened" && <span className="tag">reopened</span>}
      </div>
    </div>
  );
}

// One drafted SOP update: old step vs new step, evidence, failed fix.
export default function GapCard({ gap, actions, onChanged }) {
  const evidence = gap.evidence || [];
  const failed = gap.failed_fix || [];
  const worked = evidence.filter((e) => e.status !== "reopened");

  return (
    <article className={`gap ${gap.contested ? "contested" : ""}`}>
      <div className="gap-head">
        <h2>{gap.label || gap.sop_step_id}</h2>
        {gap.contested && <span className="badge contested">Contested</span>}
        <span className={`badge ${gap.status}`}>{gap.status}</span>
      </div>
      <div className="muted small gap-sub">
        {gap.sop_id} · {gap.sop_title} · step {gap.sop_step_id} · {CHANGE_LABEL[gap.change_type] || gap.change_type} ·{" "}
        {gap.case_count} of {gap.case_count + gap.failed_count} cases counted (threshold {gap.threshold})
      </div>
      <p>{gap.rationale}</p>

      <div className="compare">
        <div className="step old">
          <h3>Current SOP step ({gap.sop_step_id})</h3>
          {gap.old_step_text || <span className="muted">(none, this is a new step)</span>}
        </div>
        <div className="step new">
          <h3>Proposed step</h3>
          {gap.new_step_text}
          {gap.conditions?.length > 0 && (
            <ul className="conditions">
              {gap.conditions.map((c, i) => (
                <li key={i}>{c}</li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {gap.contested && failed.length > 0 && (
        <div className="failed-fix">
          <h3>Failed fix: this practice was tried and the case reopened</h3>
          {gap.failed_fix_lesson && <p style={{ margin: "0 0 8px" }}><strong>Lesson in the draft:</strong> {gap.failed_fix_lesson}</p>}
          {failed.map((f) => (
            <div key={f.ticket_id}>
              <div className="small">
                <a href={`/threads/${f.thread_id}`}>{f.thread_id}</a> · {f.ticket_id}: {f.resolution_summary}
              </div>
              {f.quotes.map((q) => (
                <Quote q={q} key={q.message_id + q.quote} />
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="evidence">
        <h3>Evidence from {worked.length} closed case{worked.length === 1 ? "" : "s"}</h3>
        {worked.map((q) => (
          <Quote q={q} key={q.message_id + q.quote} />
        ))}
      </div>

      {gap.status === "rejected" && gap.reject_reason && <p className="muted small">Rejected: {gap.reject_reason}</p>}
      <DocStatus gap={gap} onChanged={onChanged || (() => {})} />
      {actions}
    </article>
  );
}
