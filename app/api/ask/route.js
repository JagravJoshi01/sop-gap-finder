import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/ask: the demo questions.
export async function GET() {
  try {
    const { getPool } = require("../../../lib/pipeline");
    const { rows } = await getPool().query("select query_id, query_text from demo_queries order by query_id");
    return NextResponse.json({ demo: rows });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}

// POST /api/ask  body: { question }. The answer from the SOPs and past cases, no AI, fast.
export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const { getPool } = require("../../../lib/pipeline");
    const { answerQuestion } = require("../../../lib/ask");
    return NextResponse.json(await answerQuestion(getPool(), body.question));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
