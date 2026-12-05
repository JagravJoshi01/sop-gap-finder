import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/pipeline: counts and status for each stage, plus the latest run.
export async function GET() {
  try {
    const { getStatus } = require("../../../lib/pipeline");
    const { needsRun } = require("../../../lib/approvals");
    const [status, stale] = await Promise.all([getStatus(), needsRun()]);
    return NextResponse.json({ ...status, needsRun: stale, hosted: Boolean(process.env.HOSTED) });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
