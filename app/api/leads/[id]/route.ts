import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { AuthError, canTransferLead, requireUser, resolveScope } from "@/lib/rbac";
import { updateLead } from "@/lib/services/lead";

export const dynamic = "force-dynamic";

const ALLOWED_PATCH_FIELDS = [
  "name",
  "institutionName",
  "institutionType",
  "contactName",
  "designation",
  "phone",
  "mobile",
  "email",
  "website",
  "street",
  "area",
  "city",
  "state",
  "pincode",
  "country",
  "priority",
  "expectedRevenue",
  "probability",
  "source",
  "salespersonId",
  "stageId",
  "color",
  "description",
] as const;

async function loadScopedLead(leadId: string) {
  const user = await requireUser();
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      id: true,
      name: true,
      institutionName: true,
      salespersonId: true,
      stageId: true,
      expectedRevenue: true,
      probability: true,
      priority: true,
    },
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
    const { error, lead } = await loadScopedLead(params.id);
    if (error || !lead) return error!;
    return NextResponse.json({ ok: true, lead });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch lead" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const { error, user, lead } = await loadScopedLead(params.id);
    if (error || !lead) return error!;

    const body = (await req.json()) as Record<string, unknown>;
    const normalized: Record<string, unknown> = { ...body };

    // Support common field alias assigned_to / assignedTo
    if ("assigned_to" in body && !("salespersonId" in body)) {
      normalized.salespersonId = body.assigned_to;
    }
    if ("assignedTo" in body && !("salespersonId" in normalized)) {
      normalized.salespersonId = body.assignedTo;
    }

    // Strict RBAC: Salespersons cannot assign or reassign a lead's owner
    if ("salespersonId" in normalized) {
      const requestedOwner = normalized.salespersonId ? String(normalized.salespersonId) : null;
      if (!canTransferLead(user.role)) {
        return NextResponse.json(
          { error: "Forbidden: Salespersons cannot assign or transfer leads to another user." },
          { status: 403 }
        );
      }
      normalized.salespersonId = requestedOwner;
    }

    const data: Record<string, unknown> = {};
    for (const k of ALLOWED_PATCH_FIELDS) {
      if (k in normalized) data[k] = normalized[k];
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "No valid fields to update" }, { status: 400 });
    }

    const updated = await updateLead(params.id, user.id, data);
    return NextResponse.json({ ok: true, lead: updated });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update lead" },
      { status: 400 }
    );
  }
}
