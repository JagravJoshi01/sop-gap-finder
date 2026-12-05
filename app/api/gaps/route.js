import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/gaps: every drafted SOP update with its evidence.
export async function GET() {
  try {
    const { listGaps } = require("../../../lib/gaps");
    const { needsRun } = require("../../../lib/approvals");
    const [gaps, stale] = await Promise.all([listGaps(), needsRun()]);
    return NextResponse.json({ gaps, needsRun: stale });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
