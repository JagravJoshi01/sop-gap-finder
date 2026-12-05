import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/gaps/:id/reject  body: { reason }
export async function POST(request, { params }) {
  try {
    require("../../../../../lib/admin").requireAdmin(request);
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const { rejectProposal } = require("../../../../../lib/approvals");
    return NextResponse.json(await rejectProposal({ id: Number(id), reason: body.reason }));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
