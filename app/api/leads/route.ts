import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError, canTransferLead, leadScopeWhere, requireUser } from "@/lib/rbac";
import { ensureDefaultChecklist } from "@/lib/services/checklist";
import { triggerLeadSheetBackup } from "@/lib/services/googleSheets";
import { runAutomations } from "@/lib/automation/engine";

export const dynamic = "force-dynamic";

const createLeadApiSchema = z.object({
  name: z.string().trim().min(1).optional(),
  institutionName: z.string().trim().min(1).optional(),
  institutionType: z.enum(["SCHOOL", "COLLEGE", "UNIVERSITY", "COACHING", "OTHER"]).default("SCHOOL"),
  contactName: z.string().trim().optional(),
  designation: z.string().trim().optional(),
  email: z.string().trim().email().optional().or(z.literal("")),
  phone: z.string().trim().optional(),
  mobile: z.string().trim().optional(),
  website: z.string().trim().optional(),
  city: z.string().trim().optional(),
  area: z.string().trim().optional(),
  source: z.string().trim().optional(),
  notes: z.string().trim().optional(),
  description: z.string().trim().optional(),
  expectedRevenue: z.coerce.number().min(0).default(0),
  stageId: z.string().optional(),
  salespersonId: z.string().optional(),
  assigned_to: z.string().optional(),
});

export async function GET() {
  try {
    const user = await requireUser();
    const scopeWhere = await leadScopeWhere(user);
    const leads = await prisma.lead.findMany({
      where: { active: true, ...(scopeWhere || {}) },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: {
        stage: { select: { id: true, name: true } },
        salesperson: { select: { id: true, name: true, email: true } },
      },
    });
    return NextResponse.json({ ok: true, leads });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to list leads" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    const raw = (await req.json()) as Record<string, unknown>;
    const parsed = createLeadApiSchema.parse(raw);

    const institutionName = parsed.institutionName || parsed.name;
    if (!institutionName) {
      return NextResponse.json({ error: "name or institutionName is required" }, { status: 400 });
    }

    const requestedOwner = parsed.salespersonId || parsed.assigned_to;
    if (requestedOwner && requestedOwner !== user.id && !canTransferLead(user.role)) {
      return NextResponse.json(
        { error: "Forbidden: Salespersons cannot assign leads to another user." },
        { status: 403 }
      );
    }

    const stageId =
      parsed.stageId ||
      (
        await prisma.stage.findFirst({
          where: { pipeline: { isDefault: true } },
          orderBy: { sequence: "asc" },
          select: { id: true },
        })
      )?.id ||
      (await prisma.stage.findFirst({ orderBy: { sequence: "asc" }, select: { id: true } }))?.id;

    if (!stageId) {
      return NextResponse.json({ error: "No pipeline stages configured" }, { status: 400 });
    }

    const ownerId = canTransferLead(user.role) ? (requestedOwner ?? user.id) : user.id;

    const lead = await prisma.lead.create({
      data: {
        name: parsed.name || institutionName,
        institutionName,
        institutionType: parsed.institutionType,
        contactName: parsed.contactName || null,
        designation: parsed.designation || null,
        email: parsed.email || null,
        phone: parsed.phone || null,
        mobile: parsed.mobile || null,
        website: parsed.website || null,
        city: parsed.city || null,
        area: parsed.area || null,
        source: parsed.source || null,
        description: parsed.description ?? parsed.notes ?? null,
        expectedRevenue: parsed.expectedRevenue,
        stageId,
        salespersonId: ownerId,
        lastActivityAt: new Date(),
        followers: { create: { userId: user.id } },
      },
      include: {
        stage: { select: { name: true } },
        salesperson: { select: { name: true, email: true } },
      },
    });

    await ensureDefaultChecklist(lead.id, ownerId);
    await runAutomations({ kind: "ON_CREATE", lead, actorId: user.id });

    // Non-blocking Google Sheets backup right after lead save
    triggerLeadSheetBackup(lead, user.id);

    return NextResponse.json({ ok: true, id: lead.id, lead }, { status: 201 });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create lead" },
      { status: 400 }
    );
  }
}
