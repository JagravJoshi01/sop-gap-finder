import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// POST /api/gaps/:id/doc: try again to write an approved change into the Google Doc.
export async function POST(request, { params }) {
  try {
    require("../../../../../lib/admin").requireAdmin(request);
    const { id } = await params;
    const { pushToDoc } = require("../../../../../lib/approvals");
    return NextResponse.json(await pushToDoc(Number(id)));
  } catch (err) {
    return NextResponse.json({ error: err.message }, { status: err.status || 500 });
  }
}
