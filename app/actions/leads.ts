"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser, requireCan, canTransferLead, canDeleteLead, resolveScope, ForbiddenError } from "@/lib/rbac";
import { run, type ActionResult } from "@/lib/actionResult";
import { updateLead, markLost, markWon } from "@/lib/services/lead";
import { ensureDefaultChecklist } from "@/lib/services/checklist";
import { triggerLeadSheetBackup } from "@/lib/services/googleSheets";
import { runAutomations } from "@/lib/automation/engine";

const institutionTypeEnum = z.enum(["SCHOOL", "COLLEGE", "UNIVERSITY", "COACHING", "OTHER"]);

const createSchema = z.object({
  name: z.string().trim().min(1).optional(),
  institutionName: z.string().trim().min(1, "Institution name is required"),
  institutionType: institutionTypeEnum.default("SCHOOL"),
  contactName: z.string().trim().optional(),
  designation: z.string().trim().optional(),
  email: z.string().trim().email().optional().or(z.literal("")),
  phone: z.string().trim().optional(),
  mobile: z.string().trim().optional(),
  website: z.string().trim().optional(),
  expectedRevenue: z.coerce.number().min(0).default(0),
  stageId: z.string().optional(),
  salespersonId: z.string().optional(),
  source: z.string().optional(),
  city: z.string().optional(),
  area: z.string().optional(),
  tagIds: z.array(z.string()).optional(),
});

export async function checkDuplicates(input: {
  email?: string;
  phone?: string;
  institutionName?: string;
}): Promise<{ id: string; name: string; institutionName: string }[]> {
  await requireUser();
  const or = [];
  if (input.email) or.push({ email: { equals: input.email, mode: "insensitive" as const } });
  if (input.phone) or.push({ phone: input.phone });
  if (input.institutionName)
    or.push({ institutionName: { equals: input.institutionName, mode: "insensitive" as const } });
  if (!or.length) return [];
  const dups = await prisma.lead.findMany({
    where: { active: true, OR: or },
    select: { id: true, name: true, institutionName: true },
    take: 5,
  });
  return dups;
}

export async function createLead(input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const user = await requireUser();
    const data = createSchema.parse(input);

    const stageId =
      data.stageId ||
      (
        await prisma.stage.findFirst({
          where: { pipeline: { isDefault: true } },
          orderBy: { sequence: "asc" },
          select: { id: true },
        })
      )?.id ||
      (await prisma.stage.findFirst({ orderBy: { sequence: "asc" }, select: { id: true } }))?.id;
    if (!stageId) return { ok: false, error: "No stages configured." };

    if (data.salespersonId && data.salespersonId !== user.id && !canTransferLead(user.role)) {
      throw new ForbiddenError("Only Managers or above can assign leads to another salesperson");
    }
    const ownerId = canTransferLead(user.role) ? (data.salespersonId ?? user.id) : user.id;

    const lead = await prisma.lead.create({
      data: {
        name: data.name || data.institutionName,
        institutionName: data.institutionName,
        institutionType: data.institutionType,
        contactName: data.contactName,
        designation: data.designation,
        email: data.email || null,
        phone: data.phone,
        mobile: data.mobile,
        website: data.website,
        city: data.city,
        area: data.area,
        source: data.source,
        expectedRevenue: data.expectedRevenue,
        stageId,
        salespersonId: ownerId,
        lastActivityAt: new Date(),
        ...(data.tagIds?.length ? { tags: { connect: data.tagIds.map((id) => ({ id })) } } : {}),
        followers: { create: { userId: user.id } },
      },
      include: {
        stage: { select: { name: true } },
        salesperson: { select: { name: true, email: true } },
      },
    });

    await ensureDefaultChecklist(lead.id, ownerId);
    await runAutomations({ kind: "ON_CREATE", lead, actorId: user.id });
    triggerLeadSheetBackup(lead, user.id);

    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    return { ok: true, data: { id: lead.id } };
  });
}

// ---------------- CSV import ----------------

const INSTITUTION_TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY", "COACHING", "OTHER"] as const;

function matchInstitutionType(raw?: string): (typeof INSTITUTION_TYPES)[number] {
  const v = (raw || "").trim().toUpperCase();
  if (!v) return "SCHOOL";
  const direct = INSTITUTION_TYPES.find((t) => t === v);
  if (direct) return direct;
  if (/UNIVER/.test(v)) return "UNIVERSITY";
  if (/COLLEGE/.test(v)) return "COLLEGE";
  if (/COACH|TUITION|INSTITUTE|ACADEMY/.test(v)) return "COACHING";
  if (/SCHOOL/.test(v)) return "SCHOOL";
  return "OTHER";
}

function matchPriority(raw?: string): number {
  const v = (raw || "").trim().toLowerCase();
  if (!v) return 0;
  const n = Number(v);
  if (!Number.isNaN(n)) return Math.max(0, Math.min(3, Math.round(n)));
  if (/very\s*high|urgent|starred/.test(v)) return 3;
  if (/high/.test(v)) return 2;
  if (/medium|normal/.test(v)) return 1;
  return 0;
}

function toNumber(raw?: string): number {
  if (!raw) return 0;
  const n = Number(String(raw).replace(/[^0-9.-]/g, ""));
  return Number.isNaN(n) ? 0 : n;
}

export type ImportSummary = {
  created: number;
  skipped: number;
  total: number;
  errors: { row: number; institution: string; message: string }[];
};

export async function importLeads(input: {
  rows: Record<string, string>[];
  defaultStageId?: string;
  defaultSalespersonId?: string;
  skipDuplicates?: boolean;
}): Promise<ActionResult<ImportSummary>> {
  return run(async () => {
    const user = await requireUser();
    const rows = Array.isArray(input.rows) ? input.rows.slice(0, 2000) : [];
    if (rows.length === 0) return { ok: false, error: "No rows to import." };

    const stages = await prisma.stage.findMany({
      where: { pipeline: { isDefault: true } },
      orderBy: { sequence: "asc" },
      select: { id: true, name: true },
    });
    if (stages.length === 0) return { ok: false, error: "No stages configured." };

    const defaultStageId =
      (input.defaultStageId && stages.find((s) => s.id === input.defaultStageId)?.id) || stages[0].id;
    const stageByName = new Map(stages.map((s) => [s.name.trim().toLowerCase(), s.id]));

    if (
      input.defaultSalespersonId &&
      input.defaultSalespersonId !== user.id &&
      !canTransferLead(user.role)
    ) {
      throw new ForbiddenError("Only Managers or above can assign imported leads to another salesperson");
    }
    const salespersonId =
      canTransferLead(user.role) &&
      input.defaultSalespersonId &&
      (await prisma.user.findUnique({ where: { id: input.defaultSalespersonId }, select: { id: true } }))?.id;

    // Preload existing keys for fast duplicate detection
    const existing = new Set<string>();
    if (input.skipDuplicates) {
      const all = await prisma.lead.findMany({
        where: { active: true },
        select: { email: true, phone: true, mobile: true, institutionName: true },
      });
      for (const l of all) {
        if (l.email) existing.add("e:" + l.email.toLowerCase());
        if (l.phone) existing.add("p:" + l.phone.replace(/\D/g, ""));
        if (l.mobile) existing.add("p:" + l.mobile.replace(/\D/g, ""));
        if (l.institutionName) existing.add("i:" + l.institutionName.trim().toLowerCase());
      }
    }

    const summary: ImportSummary = { created: 0, skipped: 0, total: rows.length, errors: [] };

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const institutionName = (r.institutionName || "").trim();
      if (!institutionName) {
        summary.errors.push({ row: i + 1, institution: "—", message: "Missing institution name" });
        continue;
      }

      const email = (r.email || "").trim();
      const phone = (r.phone || "").trim();
      const mobile = (r.mobile || "").trim();

      if (input.skipDuplicates) {
        const keys: string[] = [];
        if (email) keys.push("e:" + email.toLowerCase());
        if (phone) keys.push("p:" + phone.replace(/\D/g, ""));
        if (mobile) keys.push("p:" + mobile.replace(/\D/g, ""));
        keys.push("i:" + institutionName.toLowerCase());
        if (keys.some((k) => existing.has(k))) {
          summary.skipped++;
          continue;
        }
      }

      const stageId =
        (r.stageName && stageByName.get(r.stageName.trim().toLowerCase())) || defaultStageId;

      try {
        const created = await prisma.lead.create({
          data: {
            name: (r.name || "").trim() || institutionName,
            institutionName,
            institutionType: matchInstitutionType(r.institutionType),
            contactName: (r.contactName || "").trim() || null,
            designation: (r.designation || "").trim() || null,
            email: email || null,
            phone: phone || null,
            mobile: mobile || null,
            website: (r.website || "").trim() || null,
            city: (r.city || "").trim() || null,
            area: (r.area || "").trim() || null,
            state: (r.state || "").trim() || null,
            pincode: (r.pincode || "").trim() || null,
            country: (r.country || "").trim() || "India",
            source: (r.source || "").trim() || "CSV import",
            expectedRevenue: toNumber(r.expectedRevenue),
            probability: Math.max(0, Math.min(100, Math.round(toNumber(r.probability)))),
            priority: matchPriority(r.priority),
            stageId,
            salespersonId: salespersonId || user.id,
            lastActivityAt: new Date(),
            followers: { create: { userId: user.id } },
          },
          include: {
            stage: { select: { name: true } },
            salesperson: { select: { name: true, email: true } },
          },
        });
        await ensureDefaultChecklist(created.id, created.salespersonId);
        triggerLeadSheetBackup(created, user.id);
        summary.created++;
        // record keys so later rows in the same file dedupe against this one
        if (input.skipDuplicates) {
          if (email) existing.add("e:" + email.toLowerCase());
          if (phone) existing.add("p:" + phone.replace(/\D/g, ""));
          existing.add("i:" + institutionName.toLowerCase());
        }
      } catch (e) {
        summary.errors.push({
          row: i + 1,
          institution: institutionName,
          message: e instanceof Error ? e.message : "Create failed",
        });
      }
    }

    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    return { ok: true, data: summary };
  });
}

export async function updateLeadFields(leadId: string, input: Record<string, unknown>): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    const allowed = [
      "name", "institutionName", "institutionType", "contactName", "designation",
      "phone", "mobile", "email", "website", "street", "area", "city", "state",
      "pincode", "country", "priority", "expectedRevenue", "probability", "source",
      "salespersonId", "stageId", "color", "description",
    ];
    const data: Record<string, unknown> = {};
    for (const k of allowed) if (k in input) data[k] = input[k];
    if ("salespersonId" in data) {
      const existing = await prisma.lead.findUnique({
        where: { id: leadId },
        select: { salespersonId: true },
      });
      const nextOwner = data.salespersonId ? String(data.salespersonId) : null;
      if (existing && nextOwner !== existing.salespersonId && !canTransferLead(user.role)) {
        throw new ForbiddenError("Only Managers or above can assign or transfer leads");
      }
      data.salespersonId = nextOwner;
    }
    await updateLead(leadId, user.id, data);
    revalidatePath(`/crm/leads/${leadId}`);
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

/** Manager-only: reassign a lead to another user and tag it "Transferred". */
export async function transferLead(leadId: string, toUserId: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireCan(canTransferLead);
    const [lead, target] = await Promise.all([
      prisma.lead.findUnique({ where: { id: leadId }, select: { id: true, salespersonId: true } }),
      prisma.user.findUnique({ where: { id: toUserId }, select: { id: true, name: true, email: true } }),
    ]);
    if (!lead) return { ok: false, error: "Lead not found." };
    if (!target) return { ok: false, error: "Target user not found." };
    if (lead.salespersonId === toUserId) return { ok: false, error: "Lead is already assigned to that person." };

    // ensure the "Transferred" tag exists
    let tag = await prisma.tag.findFirst({ where: { name: "Transferred" } });
    if (!tag) tag = await prisma.tag.create({ data: { name: "Transferred", color: 1 } });

    await prisma.lead.update({
      where: { id: leadId },
      data: {
        salespersonId: toUserId,
        lastActivityAt: new Date(),
        tags: { connect: { id: tag.id } },
        followers: {
          connectOrCreate: { where: { leadId_userId: { leadId, userId: toUserId } }, create: { userId: toUserId } },
        },
      },
    });
    await prisma.message.create({
      data: {
        leadId,
        authorId: user.id,
        type: "SYSTEM",
        body: `<p>🔀 Transferred to <b>${target.name || target.email}</b></p>`,
      },
    });

    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    revalidatePath(`/crm/leads/${leadId}`);
    return { ok: true };
  });
}

export async function changeStage(leadId: string, stageId: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await updateLead(leadId, user.id, { stageId });
    revalidatePath("/crm/pipeline");
    revalidatePath(`/crm/leads/${leadId}`);
    return { ok: true };
  });
}

export async function setPriority(leadId: string, priority: number): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await updateLead(leadId, user.id, { priority: Math.max(0, Math.min(3, priority)) });
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function setLeadTags(leadId: string, tagIds: string[]): Promise<ActionResult> {
  return run(async () => {
    await requireUser();
    await prisma.lead.update({ where: { id: leadId }, data: { tags: { set: tagIds.map((id) => ({ id })) } } });
    revalidatePath(`/crm/leads/${leadId}`);
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function markLeadLost(leadId: string, reason: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await markLost(leadId, user.id, reason || "No reason given");
    revalidatePath("/crm/pipeline");
    revalidatePath(`/crm/leads/${leadId}`);
    return { ok: true };
  });
}

export async function markLeadWon(leadId: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await markWon(leadId, user.id);
    revalidatePath("/crm/pipeline");
    revalidatePath(`/crm/leads/${leadId}`);
    return { ok: true };
  });
}

export async function archiveLead(leadId: string, archived: boolean): Promise<ActionResult> {
  return run(async () => {
    await requireUser();
    await prisma.lead.update({ where: { id: leadId }, data: { active: !archived } });
    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    return { ok: true };
  });
}

/**
 * Which of the given leads the current user is allowed to permanently delete.
 *   CEO / ADMIN  -> any lead
 *   everyone else -> only leads whose salesperson is within their visibility
 *                    scope (their own leads; COO: their whole office).
 */
async function filterDeletableLeadIds(leadIds: string[]): Promise<{ allowed: string[]; blocked: number }> {
  const user = await requireUser();
  const ids = [...new Set(leadIds.filter(Boolean))];
  if (ids.length === 0) return { allowed: [], blocked: 0 };

  const leads = await prisma.lead.findMany({
    where: { id: { in: ids } },
    select: { id: true, salespersonId: true },
  });

  if (canDeleteLead(user.role)) return { allowed: leads.map((l) => l.id), blocked: 0 };

  const scope = await resolveScope(user);
  const inScope = (ownerId: string | null) =>
    scope.all || (ownerId != null && scope.userIds.includes(ownerId));

  const allowed = leads.filter((l) => inScope(l.salespersonId)).map((l) => l.id);
  return { allowed, blocked: leads.length - allowed.length };
}

/** Permanently delete a single lead (and its calls/meetings/activities/chatter). */
export async function deleteLead(leadId: string): Promise<ActionResult> {
  return run(async () => {
    const { allowed } = await filterDeletableLeadIds([leadId]);
    if (allowed.length === 0) return { ok: false, error: "You can only delete your own leads." };
    await prisma.lead.delete({ where: { id: allowed[0] } });
    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    return { ok: true };
  });
}

/** Permanently delete several leads at once. Skips any the user may not delete. */
export async function deleteLeads(leadIds: string[]): Promise<ActionResult<{ deleted: number; blocked: number }>> {
  return run(async () => {
    const { allowed, blocked } = await filterDeletableLeadIds(leadIds);
    if (allowed.length === 0) {
      return { ok: false, error: "You can only delete your own leads." };
    }
    const res = await prisma.lead.deleteMany({ where: { id: { in: allowed } } });
    revalidatePath("/crm/pipeline");
    revalidatePath("/crm/leads");
    return { ok: true, data: { deleted: res.count, blocked } };
  });
}

// ---- bulk actions (list view) ----
export async function bulkAssign(leadIds: string[], salespersonId: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireCan(canTransferLead);
    for (const id of leadIds) await updateLead(id, user.id, { salespersonId });
    revalidatePath("/crm/leads");
    return { ok: true };
  });
}

export async function bulkChangeStage(leadIds: string[], stageId: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    for (const id of leadIds) await updateLead(id, user.id, { stageId });
    revalidatePath("/crm/leads");
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function bulkAddTag(leadIds: string[], tagId: string): Promise<ActionResult> {
  return run(async () => {
    await requireUser();
    for (const id of leadIds)
      await prisma.lead.update({ where: { id }, data: { tags: { connect: { id: tagId } } } });
    revalidatePath("/crm/leads");
    return { ok: true };
  });
}

export async function bulkArchive(leadIds: string[]): Promise<ActionResult> {
  return run(async () => {
    await requireUser();
    await prisma.lead.updateMany({ where: { id: { in: leadIds } }, data: { active: false } });
    revalidatePath("/crm/leads");
    return { ok: true };
  });
}
