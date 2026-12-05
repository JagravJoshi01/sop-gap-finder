import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/ask/summary  body: { question }. The optional AI summary (cached, with a fallback reason).
export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { getPool } = require("../../../../lib/pipeline");
    const { answerQuestion } = require("../../../../lib/ask");
    const { getSummary } = require("../../../../lib/ask-summary");
    const db = getPool();
    return NextResponse.json(await getSummary(db, await answerQuestion(db, body.question)));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
