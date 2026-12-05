"use client";

import { useEffect, useRef, useState } from "react";
import { postJson } from "./components/api";

const STATUS_LABEL = { done: "Done", running: "Running", waiting: "Waiting", failed: "Failed", empty: "No data" };

function formatTime(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

function duration(run) {
  if (!run?.startedAt || !run?.finishedAt) return "";
  const seconds = Math.round((new Date(run.finishedAt) - new Date(run.startedAt)) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export default function PipelinePage() {
  const [data, setData] = useState(null);
  const [message, setMessage] = useState("");
  const [fresh, setFresh] = useState(false);
  const [busy, setBusy] = useState(false);
  const runningRef = useRef(false);

  // Poll the status. Every 1.5 seconds while an analysis runs, every 5 seconds otherwise.
  useEffect(() => {
    let alive = true;
    let timer;
    async function tick() {
      try {
        const res = await fetch("/api/pipeline", { cache: "no-store" });
        const json = await res.json();
        if (!alive) return;
        if (json.error) setMessage(json.error);
        else {
          setData(json);
          runningRef.current = json.running;
        }
      } catch {
        if (alive) setMessage("Cannot reach the server.");
      }
      if (alive) timer = setTimeout(tick, runningRef.current ? 1500 : 5000);
    }
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);

  async function post(url, body) {
    setBusy(true);
    setMessage("");
    try {
      const { ok, status, json } = await postJson(url, body);
      if (!ok) setMessage(json.error || `Request failed (${status})`);
      else runningRef.current = url === "/api/run";
    } finally {
      setBusy(false);
    }
  }

  function runAnalysis() {
    if (fresh && !confirm("Fresh AI run deletes the saved AI answers and the analysis results, then calls Gemini again for every step (about 70 calls). If Gemini hits its daily limit the run stops and the results stay empty. Continue?")) return;
    post("/api/run", { fresh });
  }

  function resetData() {
    if (!confirm("Reset data empties all tables, including analysis results, drafts and approved SOP versions, and loads the original data again. Continue?")) return;
    post("/api/reset", { confirm: true });
  }

  const running = data?.running;
  const run = data?.run;

  return (
    <>
      <h1>Pipeline</h1>
      <p className="muted">Each stage turns the previous one into something more useful, from raw threads to drafted SOP updates.</p>

      {data?.needsRun && (
        <div className="notice">
          <strong>Run analysis needed.</strong> A draft was approved, so the SOPs changed after the last analysis. Run it again to check the gaps against the new SOP steps.
        </div>
      )}

      <section className="card controls">
        <div className="buttons">
          <button className="primary" onClick={runAnalysis} disabled={busy || running || data?.hosted}>
            {running ? "Running..." : "Run analysis"}
          </button>
          <label className="check">
            <input type="checkbox" checked={fresh} onChange={(e) => setFresh(e.target.checked)} disabled={running} />
            Fresh AI run
          </label>
          <button className="danger" onClick={resetData} disabled={busy || running || data?.hosted}>
            Reset data
          </button>
        </div>
        <p className="muted small">
          By default, saved AI answers are reused, so an unchanged re-run takes seconds and makes no API calls. Fresh AI run calls Gemini again for every step.
        </p>

        {data?.hosted && <p className="muted small">This is the hosted app. Run analysis and Reset data work in the local app only. Everything else here is live.</p>}
        {running && (
          <p className="status running-text">
            Running {run?.currentStage ? <strong>{run.currentStage}</strong> : "..."}
            {data.progress ? <span className="muted"> &nbsp;{data.progress}</span> : null}
          </p>
        )}
        {!running && run && run.status === "done" && (
          <p className="status ok-text">
            Last run finished {formatTime(run.finishedAt)} ({duration(run)}){run.fresh ? ", fresh AI run" : ""}.
          </p>
        )}
        {!running && run && run.status === "failed" && (
          <div className="errorbox">
            <strong>Last run failed.</strong> {run.error}
            <div className="muted small">Started {formatTime(run.startedAt)}. Results from earlier stages and earlier runs are kept.</div>
          </div>
        )}
        {message && <div className="errorbox">{message}</div>}
      </section>

      <section className="flow">
        {(data?.stages || []).map((s, i) => (
          <div key={s.key} className={`box ${s.status}`}>
            <div className="box-head">
              <span className="num">{i + 1}</span>
              <h2>{s.title}</h2>
              <span className={`pill ${s.status}`}>{STATUS_LABEL[s.status]}</span>
            </div>
            <div className="main">{s.main}</div>
            {s.details.map((d, j) => (
              <div className="detail" key={j}>
                {d}
              </div>
            ))}
            {s.model && <div className="model">{s.model}</div>}
            {s.error && <div className="boxerror">{s.error}</div>}
          </div>
        ))}
        {!data && <p className="muted">Loading...</p>}
      </section>
    </>
  );
}
