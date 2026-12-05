import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/sops: every SOP with its current steps and version history.
export async function GET() {
  try {
    const { listSops } = require("../../../lib/browse");
    return NextResponse.json({ sops: await listSops() });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
