import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, canApproveChecklist, requireUser, resolveScope } from "@/lib/rbac";
import {
  createChecklistItem,
  deleteChecklistItem,
  getChecklistApprovalState,
  listLeadChecklist,
  setChecklistApproval,
  updateChecklistItem,
} from "@/lib/services/checklist";

export const dynamic = "force-dynamic";

async function checkLeadAccess(leadId: string) {
  const user = await requireUser();
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, salespersonId: true },
  });
  if (!lead) {
    return { error: NextResponse.json({ error: "Lead not found" }, { status: 404 }), user, lead: null };
  }
  const scope = await resolveScope(user);
  const inScope = scope.all || (lead.salespersonId != null && scope.userIds.includes(lead.salespersonId));
  if (!inScope) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }), user, lead: null };
  }
  return { error: null, user, lead };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const { error, user, lead } = await checkLeadAccess(id);
    if (error || !lead) return error!;

    const [items, approval] = await Promise.all([
      listLeadChecklist(id),
      getChecklistApprovalState(id),
    ]);

    return NextResponse.json({
      ok: true,
      currentUserId: user.id,
      canApprove: canApproveChecklist(user.id, lead.salespersonId),
      approval,
      items,
    });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load checklist" },
      { status: 500 }
    );
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const { error, user, lead } = await checkLeadAccess(id);
    if (error || !lead) return error!;

    const body = (await req.json()) as { title?: unknown; action?: unknown; approved?: unknown };

    // Handle checklist approval if invoked via POST action
    if (body.action === "approve" || body.action === "unapprove") {
      const approved = body.action === "approve" ? true : Boolean(body.approved);
      const result = await setChecklistApproval(id, user.id, approved);
      if (result.status === "forbidden") {
        return NextResponse.json(
          { error: "Forbidden: Only the assigned salesperson can approve and finalize their checklist." },
          { status: 403 }
        );
      }
      if (result.status === "not_found") {
        return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      }
      const items = await listLeadChecklist(id);
      return NextResponse.json({ ok: true, approval: result.approval, items });
    }

    if (typeof body.title !== "string" || !body.title.trim()) {
      return NextResponse.json({ error: "Checklist item title is required" }, { status: 400 });
    }

    // Every user creates & owns their own checklist items (ownerId === currentUser.id)
    const item = await createChecklistItem(id, user.id, body.title);
    const items = await listLeadChecklist(id);
    return NextResponse.json({ ok: true, item, items }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add checklist item" },
      { status: 400 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const { error, user, lead } = await checkLeadAccess(id);
    if (error || !lead) return error!;

    const body = (await req.json()) as {
      action?: unknown;
      approved?: unknown;
      itemId?: unknown;
      completed?: unknown;
      title?: unknown;
    };

    if (body.action === "approve" || body.action === "unapprove") {
      const approved = body.action === "approve";
      const result = await setChecklistApproval(id, user.id, approved);
      if (result.status === "forbidden") {
        return NextResponse.json(
          { error: "Forbidden: Only the assigned salesperson can approve and finalize their checklist." },
          { status: 403 }
        );
      }
      if (result.status === "not_found") {
        return NextResponse.json({ error: "Lead not found" }, { status: 404 });
      }
      const items = await listLeadChecklist(id);
      return NextResponse.json({ ok: true, approval: result.approval, items });
    }

    if (typeof body.itemId !== "string" || !body.itemId) {
      return NextResponse.json({ error: "itemId is required" }, { status: 400 });
    }

    const res = await updateChecklistItem(id, body.itemId, user.id, lead.salespersonId, {
      ...(typeof body.completed === "boolean" ? { completed: body.completed } : {}),
      ...(typeof body.title === "string" ? { title: body.title } : {}),
    });

    if (res.status === "not_found") {
      return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });
    }
    if (res.status === "forbidden") {
      return NextResponse.json(
        { error: "Forbidden: You can only edit or check your own checklist items." },
        { status: 403 }
      );
    }

    const items = await listLeadChecklist(id);
    return NextResponse.json({ ok: true, item: res.item, items });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update checklist item" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const { error, user, lead } = await checkLeadAccess(id);
    if (error || !lead) return error!;

    let itemId = req.nextUrl.searchParams.get("itemId") || "";
    if (!itemId) {
      try {
        const body = (await req.json()) as { itemId?: unknown };
        if (typeof body.itemId === "string") itemId = body.itemId;
      } catch {
        // ignore empty body
      }
    }

    if (!itemId) {
      return NextResponse.json({ error: "itemId is required" }, { status: 400 });
    }

    const status = await deleteChecklistItem(id, itemId, user.id, lead.salespersonId);
    if (status === "not_found") {
      return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });
    }
    if (status === "forbidden") {
      return NextResponse.json(
        { error: "Forbidden: You can only delete your own checklist items." },
        { status: 403 }
      );
    }

    const items = await listLeadChecklist(id);
    return NextResponse.json({ ok: true, items });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete checklist item" },
      { status: 400 }
    );
  }
}
