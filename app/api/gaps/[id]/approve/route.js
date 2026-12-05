import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/gaps/:id/approve  body: { text?, ackFailedFix? }
export async function POST(request, { params }) {
  try {
    require("../../../../../lib/admin").requireAdmin(request);
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const { approveProposal } = require("../../../../../lib/approvals");
    return NextResponse.json(await approveProposal({ id: Number(id), text: body.text, ackFailedFix: body.ackFailedFix }));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
