"use client";

import { useState } from "react";
import { postJson } from "./api";

// Shows whether an approved change reached the Google Doc, with a retry if it did not.
export default function DocStatus({ gap, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!["approved", "edited"].includes(gap.status)) return null;

  async function retry() {
    setBusy(true);
    setError("");
    const { ok, json } = await postJson(`/api/gaps/${gap.id}/doc`, {});
    setBusy(false);
    if (!ok) setError(json.error || "Could not reach the server.");
    else if (json.status === "failed") setError(json.error);
    onChanged();
  }

  return (
    <div className="doc-status">
      {gap.doc_status === "ok" && (
        <span className="ok-text">
          Google Doc updated{gap.doc_url ? <> · <a href={gap.doc_url} target="_blank" rel="noreferrer">open the doc</a></> : null}
        </span>
      )}
      {gap.doc_status === "failed" && (
        <span className="failed-text">
          The SOP was updated here, but the Google Doc was not: {gap.doc_error}{" "}
          <button disabled={busy} onClick={retry}>{busy ? "Trying..." : "Retry doc update"}</button>
        </span>
      )}
      {!gap.doc_status && (
        <span className="muted small">
          Google Docs not updated (not connected when this was approved).{" "}
          <button disabled={busy} onClick={retry}>{busy ? "Trying..." : "Update the doc now"}</button>
        </span>
      )}
      {error && <div className="errorbox">{error}</div>}
    </div>
  );
}
