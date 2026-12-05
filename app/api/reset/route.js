import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/reset  { "confirm": true }: empty all tables and load the Excel data again.
export async function POST(request) {
  try {
    const { requireAdmin, localOnly } = require("../../../lib/admin");
    requireAdmin(request);
    localOnly("Reset data");
    const body = await request.json().catch(() => ({}));
    if (body.confirm !== true) {
      return NextResponse.json({ error: "Send { confirm: true } to reset the data." }, { status: 400 });
    }
    const { resetData } = require("../../../lib/pipeline");
    await resetData();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
