"use client";

import { useCallback, useEffect, useState } from "react";
import GapCard from "../components/GapCard";
import GapActions from "../components/GapActions";

export default function GapsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(() => {
    return fetch("/api/gaps", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => (j.error ? setError(j.error) : setData(j)))
      .catch(() => setError("Cannot reach the server."));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function afterAction(result) {
    if (result?.versionNo) {
      const doc = result.doc?.status === "ok" ? " The Google Doc was updated too." : result.doc?.status === "failed" ? " The Google Doc update failed, see the card to retry." : "";
      setDone(`Approved. ${result.sopId} is now version ${result.versionNo}.${doc}`);
    }
    else if (result?.status === "rejected") setDone("Rejected. The reason is saved, so this change will not be suggested again.");
    load();
  }

  const gaps = data?.gaps;
  return (
    <>
      <h1>Gaps</h1>
      <p className="muted">SOP steps where real cases were solved differently, with the drafted update and the evidence behind it.</p>
      {data?.needsRun && (
        <div className="notice">
          <strong>Run analysis needed.</strong> A draft was approved, so the SOPs changed after these results were made.{" "}
          <a href="/">Go to the Pipeline page</a> and run the analysis again.
        </div>
      )}
      {done && <div className="done-note">{done}</div>}
      {error && <div className="errorbox">{error}</div>}
      {!gaps && !error && <p className="muted">Loading...</p>}
      {gaps && gaps.length === 0 && <p className="muted">No gaps yet. Run the analysis on the Pipeline page.</p>}
      {gaps &&
        gaps.map((g) => (
          <GapCard key={g.id} gap={g} onChanged={load} actions={g.status === "pending" ? <GapActions gap={g} onDone={afterAction} /> : null} />
        ))}
    </>
  );
}
