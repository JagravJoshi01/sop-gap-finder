"use client";

import { useEffect, useState } from "react";

function day(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

export default function SopsPage() {
  const [sops, setSops] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/sops", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => (j.error ? setError(j.error) : setSops(j.sops)))
      .catch(() => setError("Cannot reach the server."));
  }, []);

  return (
    <>
      <h1>SOPs</h1>
      <p className="muted">The current steps of every SOP and the version history. A new version is saved each time a draft is approved.</p>
      {error && <div className="errorbox">{error}</div>}
      {!sops && !error && <p className="muted">Loading...</p>}
      {(sops || []).map((s) => {
        const latest = s.versions[0];
        return (
          <details className="sop" key={s.sop_id}>
            <summary>
              <strong>{s.sop_id}</strong> {s.title}
              <span className="badge">{s.step_count} steps</span>
              <span className={`badge ${s.versions.length > 1 ? "approved" : ""}`}>version {latest ? latest.version_no : 1}</span>
              <span className="muted small">owner {s.owner}</span>
            </summary>
            <h3>Current steps</h3>
            <ol>
              {s.steps.map((st) => (
                <li key={st.step_id}>
                  {st.text} <span className="muted small">({st.step_id})</span>
                </li>
              ))}
            </ol>
            <h3>Version history</h3>
            {s.versions.length === 0 && <p className="muted small">No versions saved yet. Version 1 is saved the first time gaps are detected.</p>}
            {s.versions.map((v) => (
              <details className="version" key={v.version_no}>
                <summary>
                  <strong>Version {v.version_no}</strong> · {v.change_note} <span className="muted small">{day(v.created_at)}</span>
                </summary>
                <ol>
                  {v.steps.map((st) => (
                    <li key={st.step_id}>
                      {st.text} <span className="muted small">({st.step_id})</span>
                    </li>
                  ))}
                </ol>
              </details>
            ))}
          </details>
        );
      })}
    </>
  );
}
