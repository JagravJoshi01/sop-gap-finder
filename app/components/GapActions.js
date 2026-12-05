"use client";

import { useRef, useState } from "react";
import { postJson } from "./api";

// Approve / Edit / Reject buttons for one pending gap.
// `busyRef` blocks a second click before React has re-rendered, so a double click sends one request.
export default function GapActions({ gap, onDone }) {
  const [mode, setMode] = useState("view"); // view | edit | reject
  const [text, setText] = useState(gap.new_step_text);
  const [reason, setReason] = useState("");
  const [ack, setAck] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function send(path, body) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      const { ok, status, json } = await postJson(`/api/gaps/${gap.id}/${path}`, body);
      if (!ok) {
        setError(json.error || `Request failed (${status})`);
        if (status === 409) onDone(); // someone else changed it, show the current state
      } else {
        onDone(json);
      }
    } catch {
      setError("Cannot reach the server.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const needsAck = gap.contested && !ack;
  const editedText = mode === "edit" ? text : undefined;

  return (
    <div className="actions">
      {gap.contested && (
        <label className="check ack">
          <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} disabled={busy} />
          I have read the failed fix
        </label>
      )}

      {mode === "edit" && (
        <textarea className="edit-box" rows={4} value={text} onChange={(e) => setText(e.target.value)} disabled={busy} />
      )}
      {mode === "reject" && (
        <textarea
          className="edit-box"
          rows={3}
          placeholder="Reason for rejecting (required). It is stored so this change is not suggested again."
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          disabled={busy}
        />
      )}

      <div className="buttons">
        {mode !== "reject" && (
          <button
            className="primary"
            disabled={busy || needsAck || (mode === "edit" && !text.trim())}
            title={needsAck ? "Tick \"I have read the failed fix\" first" : ""}
            onClick={() => send("approve", { text: editedText, ackFailedFix: ack })}
          >
            {mode === "edit" ? "Approve edited step" : "Approve"}
          </button>
        )}
        {mode === "view" && (
          <button disabled={busy} onClick={() => setMode("edit")}>Edit</button>
        )}
        {mode !== "reject" && mode === "view" && (
          <button className="danger-outline" disabled={busy} onClick={() => setMode("reject")}>Reject</button>
        )}
        {mode === "reject" && (
          <button className="danger-solid" disabled={busy || !reason.trim()} onClick={() => send("reject", { reason })}>
            Confirm reject
          </button>
        )}
        {mode !== "view" && (
          <button
            disabled={busy}
            onClick={() => {
              setMode("view");
              setText(gap.new_step_text);
              setError("");
            }}
          >
            Cancel
          </button>
        )}
      </div>
      {error && <div className="errorbox">{error}</div>}
    </div>
  );
}
