"use client";

import { useEffect, useRef, useState } from "react";

const SUMMARY_NOTE = {
  quota: "AI summary unavailable: the daily Gemini limit is used up. The answer below comes straight from the SOP and past cases.",
  busy: "AI summary unavailable right now. The answer below comes straight from the SOP and past cases.",
  invalid: "AI summary skipped because it cited something that is not in the sources. The answer below is unaffected.",
};

function Thread({ id, message }) {
  return <a href={message ? `/threads/${id}#${message.messageId}` : `/threads/${id}`}>{id}</a>;
}

export default function AskPage() {
  const [demo, setDemo] = useState([]);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [summary, setSummary] = useState(null); // null = not asked, "loading", or the result object
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const askId = useRef(0); // ignore a slow summary from an earlier question

  useEffect(() => {
    fetch("/api/ask", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => setDemo(j.demo || []))
      .catch(() => {});
  }, []);

  async function post(url, q) {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: q }) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || `Request failed (${res.status})`);
    return json;
  }

  async function ask(q) {
    const text = (q ?? question).trim();
    if (!text || busy) return;
    const id = ++askId.current;
    setQuestion(text);
    setBusy(true);
    setError("");
    setAnswer(null);
    setSummary(null);
    try {
      const result = await post("/api/ask", text); // the answer shows at once, no AI
      if (id !== askId.current) return;
      setAnswer(result);
      if (result.matched) {
        setSummary("loading");
        post("/api/ask/summary", text)
          .then((s) => id === askId.current && setSummary(s))
          .catch(() => id === askId.current && setSummary({ summary: null, reason: "busy" }));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Ask</h1>
      <p className="muted">Ask an ops question. The answer comes from the current SOPs and past cases. Every part shows its SOP and thread IDs.</p>

      <section className="card">
        <form onSubmit={(e) => { e.preventDefault(); ask(); }} className="ask-form">
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="For example: a rider says his payout is short. What do we do?" maxLength={500} />
          <button className="primary" disabled={busy || !question.trim()}>{busy ? "Searching..." : "Ask"}</button>
        </form>
        <div className="demo-list">
          <span className="muted small">Try:</span>
          {demo.map((d) => (
            <button key={d.query_id} className="chip" disabled={busy} onClick={() => ask(d.query_text)}>{d.query_text}</button>
          ))}
        </div>
      </section>

      {error && <div className="errorbox">{error}</div>}
      {answer && !answer.matched && <div className="notice">{answer.notice}</div>}

      {answer?.matched && (
        <>
          <section className="card summary">
            <h3>Summary</h3>
            {summary === "loading" && <p className="muted">Writing a short summary...</p>}
            {summary && summary !== "loading" && summary.summary && (
              <>
                <p>{summary.summary}</p>
                <p className="muted small">AI summary ({summary.model}{summary.cached ? ", saved" : ""}). The sections below are the source of truth.</p>
              </>
            )}
            {summary && summary !== "loading" && !summary.summary && <p className="muted">{SUMMARY_NOTE[summary.reason] || SUMMARY_NOTE.busy}</p>}
          </section>

          <section className="card">
            <h3>
              {answer.matched.sopId} · {answer.matched.title} <span className="badge">version {answer.matched.version}</span>
            </h3>
            <ol>
              {answer.steps.map((s) => (
                <li key={s.step_id}>{s.text} <span className="muted small">({s.step_id})</span></li>
              ))}
            </ol>
            {answer.alsoRelated.length > 0 && (
              <p className="muted small">Also possibly relevant: {answer.alsoRelated.map((s) => `${s.sopId} ${s.title}`).join("; ")}</p>
            )}
          </section>

          {answer.practice.length > 0 && (
            <section className="card">
              <h3>What people actually do</h3>
              {answer.practice.map((p) => (
                <div key={p.proposalId} className={`practice ${p.contested ? "contested" : ""}`}>
                  <div>
                    <span className={`badge ${p.state === "differs" ? "contested" : "approved"}`}>
                      {p.state === "differs" ? "Practice differs from the SOP" : `Already in the SOP (version ${p.versionNo})`}
                    </span>
                    {p.contested && <span className="badge contested">Contested</span>}
                    <span className="muted small"> step {p.stepId} · {p.casesText} · threads {p.threads.map((t) => <span key={t}><Thread id={t} />{" "}</span>)}</span>
                  </div>
                  <p>{p.summary}</p>
                  <p className="small"><strong>Proposed step:</strong> {p.newStep}</p>
                  {p.failedFix && (
                    <p className="small failed-fix-inline">
                      <strong>Failed fix</strong> (thread {p.failedFix.threads.map((t) => <span key={t}><Thread id={t} />{" "}</span>)}): {p.failedFix.lesson}
                    </p>
                  )}
                </div>
              ))}
              <p className="muted small"><a href="/gaps">See the evidence on the Gaps page</a></p>
            </section>
          )}

          <section className="card">
            <h3>Closest past cases</h3>
            {answer.cases.map((c) => (
              <div className="case" key={c.ticketId}>
                <div>
                  <strong><Thread id={c.threadId} message={c.message} /></strong> · {c.ticketId} · {c.sopId} · {c.city}, {c.zone}
                  {c.status === "reopened" && <span className="badge rejected">reopened</span>}
                </div>
                <div className="small">{c.summary}</div>
                {c.message && <div className="quote small">“{c.message.text}” <span className="muted">{c.message.messageId}, {c.message.author}</span></div>}
              </div>
            ))}
          </section>

          <p className="muted small">
            Sources: SOPs {answer.sources.sops.join(", ")} · threads {answer.sources.threads.join(", ")} · tickets {answer.sources.tickets.join(", ")}
          </p>
        </>
      )}
    </>
  );
}
