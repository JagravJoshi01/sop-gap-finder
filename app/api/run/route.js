import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/run  { "fresh": false }: start an analysis in the background.
export async function POST(request) {
  try {
    const { requireAdmin, localOnly } = require("../../../lib/admin");
    requireAdmin(request);
    localOnly("Run analysis");
    const body = await request.json().catch(() => ({}));
    const { startRun } = require("../../../lib/pipeline");
    const runId = await startRun({ fresh: body.fresh === true });
    return NextResponse.json({ runId }, { status: 202 });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
