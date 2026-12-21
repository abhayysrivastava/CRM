import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, requireUser, resolveScope } from "@/lib/rbac";
import { setChecklistApproval } from "@/lib/services/checklist";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();
    const lead = await prisma.lead.findUnique({
      where: { id: params.id },
      select: { id: true, salespersonId: true },
    });
    if (!lead) {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    const scope = await resolveScope(user);
    const inScope =
      scope.all || (lead.salespersonId != null && scope.userIds.includes(lead.salespersonId));
    if (!inScope) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    let approved = true;
    try {
      const body = (await req.json()) as { approved?: unknown };
      if (typeof body.approved === "boolean") approved = body.approved;
    } catch {
      // default approve = true
    }

    const res = await setChecklistApproval(params.id, user.id, approved);
    if (res.status === "forbidden") {
      return NextResponse.json(
        { error: "Forbidden: Only the assigned salesperson can approve and finalize their checklist." },
        { status: 403 }
      );
    }
    if (res.status === "not_found") {
      return NextResponse.json({ error: "Lead not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, approval: res.approval });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to approve checklist" },
      { status: 400 }
    );
  }
}
