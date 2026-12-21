import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, canTransferLead, requireUser, resolveScope } from "@/lib/rbac";
import { updateLead } from "@/lib/services/lead";

export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireUser();

    if (!canTransferLead(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can transfer leads." },
        { status: 403 }
      );
    }

    const body = (await req.json()) as {
      toUserId?: unknown;
      salespersonId?: unknown;
      assigned_to?: unknown;
      note?: unknown;
    };
    const rawTarget = body.toUserId ?? body.salespersonId ?? body.assigned_to;
    const toUserId = typeof rawTarget === "string" ? rawTarget.trim() : "";
    if (!toUserId) {
      return NextResponse.json({ error: "toUserId is required" }, { status: 400 });
    }

    const [lead, target] = await Promise.all([
      prisma.lead.findUnique({ where: { id: params.id }, select: { id: true, salespersonId: true } }),
      prisma.user.findUnique({ where: { id: toUserId }, select: { id: true, name: true, email: true } }),
    ]);

    if (!lead || !target) {
      return NextResponse.json({ error: "Lead or target user not found" }, { status: 404 });
    }

    const scope = await resolveScope(user);
    if (!scope.all && !scope.userIds.includes(lead.salespersonId ?? "")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    await updateLead(params.id, user.id, { salespersonId: toUserId });

    const note = typeof body.note === "string" && body.note.trim() ? ` — ${body.note.trim()}` : "";
    await prisma.message.create({
      data: {
        leadId: params.id,
        authorId: user.id,
        type: "SYSTEM",
        body: `<p>Lead transferred to <b>${target.name || target.email}</b>${note}</p>`,
      },
    });

    return NextResponse.json({ ok: true, leadId: params.id, salespersonId: toUserId });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to transfer lead" },
      { status: 400 }
    );
  }
}
