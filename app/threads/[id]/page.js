"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";

function time(iso) {
  return iso ? new Date(iso).toLocaleString() : "";
}

export default function ThreadPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch(`/api/threads/${id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j.error) return setError(j.error);
        setData(j);
        // Jump to the cited message once it is on the page (the browser cannot do it before the data loads).
        setTimeout(() => document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "center" }), 50);
      })
      .catch(() => setError("Cannot reach the server."));
  }, [id]);

  if (error) return <div className="errorbox">{error}</div>;
  if (!data) return <p className="muted">Loading...</p>;
  const { thread, messages, ticket, sop } = data;

  return (
    <>
      <p className="small"><a href="/gaps">Back to gaps</a></p>
      <h1>Thread {thread.thread_id}</h1>
      <p className="muted">
        {thread.channel} · {thread.city}, {thread.zone} · <a href="/sops">{sop?.sop_id} {sop?.title}</a>
      </p>

      {ticket && (
        <section className="card">
          <div className="kv">
            <div><span>Ticket</span> {ticket.ticket_id}</div>
            <div>
              <span>Status</span> <span className={`badge ${ticket.status === "reopened" ? "rejected" : "approved"}`}>{ticket.status}</span>
            </div>
            <div><span>Reopened</span> {ticket.reopen_count} time(s)</div>
            <div><span>Resolution</span> {ticket.resolution_minutes} min</div>
          </div>
          <p style={{ marginBottom: 0 }}>{ticket.resolution_summary}</p>
        </section>
      )}

      <section className="card">
        {messages.map((m) => (
          <div className="msg" id={m.message_id} key={m.message_id}>
            <div className="who">
              <strong>{m.author}</strong>{m.author_role ? ` (${m.author_role})` : ""} ·{time(m.posted_at)} · {m.message_id}
            </div>
            <div>{m.text}</div>
          </div>
        ))}
        {thread.closure_note && <p className="muted small">Closure note: {thread.closure_note}</p>}
      </section>
    </>
  );
}
