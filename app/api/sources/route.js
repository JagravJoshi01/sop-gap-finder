import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/sources: the connections (Docs, Sheet, Slack) with last sync and counts.
export async function GET() {
  try {
    const { getPool } = require("../../../lib/pipeline");
    const { listSources } = require("../../../lib/sources");
    const { isConfigured } = require("../../../lib/google");
    const slackConfigured = Boolean(process.env.SLACK_BOT_TOKEN);
    const sources = await listSources(getPool());
    return NextResponse.json({
      sources: sources.map((s) => ({ ...s, configured: s.key === "slack" ? slackConfigured : isConfigured() })),
      hosted: Boolean(process.env.HOSTED),
    });
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
