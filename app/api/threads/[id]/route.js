import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/threads/:id: one Slack thread with its ticket.
export async function GET(request, { params }) {
  try {
    const { id } = await params;
    const { getThread } = require("../../../../lib/browse");
    const found = await getThread(id);
    if (!found) return NextResponse.json({ error: `Thread ${id} not found.` }, { status: 404 });
    return NextResponse.json(found);
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
