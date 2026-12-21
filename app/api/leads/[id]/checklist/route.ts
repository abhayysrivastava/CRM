import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, canManageChecklist, requireUser, resolveScope } from "@/lib/rbac";
import {
  createChecklistItem,
  deleteChecklistItem,
  listLeadChecklist,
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
    return { error: NextResponse.json({ error: "Lead not found" }, { status: 404 }), user };
  }
  const scope = await resolveScope(user);
  const inScope = scope.all || (lead.salespersonId != null && scope.userIds.includes(lead.salespersonId));
  if (!inScope) {
    return { error: NextResponse.json({ error: "Forbidden" }, { status: 403 }), user };
  }
  return { error: null, user };
}

export async function GET(
  _req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { id } = params;
    const { error, user } = await checkLeadAccess(id);
    if (error) return error;

    const items = await listLeadChecklist(id);
    return NextResponse.json({
      ok: true,
      canEdit: canManageChecklist(user.role),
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
    const { error, user } = await checkLeadAccess(id);
    if (error) return error;

    if (!canManageChecklist(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can modify salesperson checklists." },
        { status: 403 }
      );
    }

    const body = (await req.json()) as { title?: unknown };
    if (typeof body.title !== "string" || !body.title.trim()) {
      return NextResponse.json({ error: "Checklist item title is required" }, { status: 400 });
    }

    const item = await createChecklistItem(id, body.title);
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
    const { error, user } = await checkLeadAccess(id);
    if (error) return error;

    if (!canManageChecklist(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can modify salesperson checklists." },
        { status: 403 }
      );
    }

    const body = (await req.json()) as { itemId?: unknown; completed?: unknown; title?: unknown };
    if (typeof body.itemId !== "string" || !body.itemId) {
      return NextResponse.json({ error: "itemId is required" }, { status: 400 });
    }

    const item = await updateChecklistItem(id, body.itemId, user.id, {
      ...(typeof body.completed === "boolean" ? { completed: body.completed } : {}),
      ...(typeof body.title === "string" ? { title: body.title } : {}),
    });

    if (!item) {
      return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });
    }

    const items = await listLeadChecklist(id);
    return NextResponse.json({ ok: true, item, items });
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
    const { error, user } = await checkLeadAccess(id);
    if (error) return error;

    if (!canManageChecklist(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Only Managers or above can modify salesperson checklists." },
        { status: 403 }
      );
    }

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

    const deleted = await deleteChecklistItem(id, itemId);
    if (!deleted) {
      return NextResponse.json({ error: "Checklist item not found" }, { status: 404 });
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
