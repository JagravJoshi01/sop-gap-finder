"use client";

import { useCallback, useEffect, useState } from "react";
import { postJson } from "../components/api";

const STATUS_LABEL = { ok: "Synced", failed: "Failed", never: "Never synced" };

function when(iso) {
  return iso ? new Date(iso).toLocaleString() : "never";
}

function countsText(source) {
  const c = source.counts || {};
  if (source.key === "docs") return c.sops ? `${c.sops} SOPs, ${c.steps} steps` : "";
  if (source.key === "sheet") return c.rows !== undefined ? `${c.rows} rows: ${c.new} new, ${c.updated} updated, ${c.unchanged} unchanged` : "";
  if (source.key === "slack") return c.threads !== undefined ? `${c.threads} threads, ${c.messages} messages` : "";
  return "";
}

export default function SourcesPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState({});

  const load = useCallback(() => {
    return fetch("/api/sources", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => (j.error ? setError(j.error) : setData(j)))
      .catch(() => setError("Cannot reach the server."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function sync(key) {
    setBusy(key);
    setError("");
    const { ok, json } = await postJson("/api/sync", { source: key });
    setBusy("");
    if (!ok) setResult((r) => ({ ...r, [key]: { error: json.error || "Sync failed" } }));
    else setResult((r) => ({ ...r, [key]: { message: json.message } }));
    load();
  }

  return (
    <>
      <h1>Sources</h1>
      <p className="muted">
        The three connections that feed the analysis. Sync pulls the latest. If something changed, run the analysis again on the Pipeline page.
      </p>
      {error && <div className="errorbox">{error}</div>}
      {!data && !error && <p className="muted">Loading...</p>}
      <section className="flow">
        {(data?.sources || []).map((s) => (
          <div className={`box ${s.status === "failed" ? "failed" : ""}`} key={s.key}>
            <div className="box-head">
              <h2>{s.title}</h2>
              <span className={`pill ${s.status === "ok" ? "done" : s.status === "failed" ? "failed" : ""}`}>
                {s.configured ? STATUS_LABEL[s.status] : "Not connected"}
              </span>
            </div>
            <div className="detail">{s.what}</div>
            <div className="main small-main">{countsText(s) || "No sync yet"}</div>
            <div className="detail">Last sync: {when(s.lastSyncedAt)}</div>
            {(result[s.key]?.message || s.message) && <div className="detail">{result[s.key]?.message || s.message}</div>}
            {(result[s.key]?.error || s.error) && <div className="boxerror">{result[s.key]?.error || s.error}</div>}
            <div className="buttons" style={{ marginTop: 12 }}>
              <button className="primary" disabled={!s.configured || busy === s.key} onClick={() => sync(s.key)}>
                {busy === s.key ? "Syncing..." : "Sync now"}
              </button>
            </div>
          </div>
        ))}
      </section>
    </>
  );
}
