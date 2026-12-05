import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

// POST /api/sync  { source: "docs" | "sheet" | "slack" }: pull the latest from that connection.
export async function POST(request) {
  let client;
  try {
    require("../../../lib/admin").requireAdmin(request);
    const body = await request.json().catch(() => ({}));
    const { runSync } = require("../../../lib/sync");
    const { getPool } = require("../../../lib/pipeline");
    client = await getPool().connect();
    return NextResponse.json(await runSync(client, body.source));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  } finally {
    if (client) client.release();
  }
}
