import { prisma } from "@/lib/db";
import { canApproveChecklist, canManageChecklistItem } from "@/lib/roles";

export const DEFAULT_CHECKLIST_TITLES = [
  "Contact verified",
  "Requirement discovery done",
  "Demo / meeting scheduled",
  "Commercial proposal shared",
  "Decision maker engaged",
] as const;

export type ChecklistUserRef = { id: string; name: string | null; email: string } | null;

export type ChecklistItemDTO = {
  id: string;
  leadId: string;
  ownerId: string | null;
  title: string;
  completed: boolean;
  sequence: number;
  completedAt: string | null;
  owner: ChecklistUserRef;
  completedBy: ChecklistUserRef;
};

export type ChecklistApprovalDTO = {
  approved: boolean;
  approvedAt: string | null;
  approvedBy: ChecklistUserRef;
  leadOwnerId: string | null;
};

export async function ensureDefaultChecklist(leadId: string, ownerId?: string | null): Promise<void> {
  const existing = await prisma.leadChecklistItem.count({ where: { leadId } });
  if (existing > 0) return;

  let effectiveOwnerId = ownerId ?? null;
  if (!effectiveOwnerId) {
    const lead = await prisma.lead.findUnique({ where: { id: leadId }, select: { salespersonId: true } });
    effectiveOwnerId = lead?.salespersonId ?? null;
  }

  await prisma.leadChecklistItem.createMany({
    data: DEFAULT_CHECKLIST_TITLES.map((title, idx) => ({
      leadId,
      ownerId: effectiveOwnerId,
      title,
      sequence: idx + 1,
      completed: false,
    })),
  });
}

function toDto(item: {
  id: string;
  leadId: string;
  ownerId: string | null;
  title: string;
  completed: boolean;
  sequence: number;
  completedAt: Date | null;
  owner: ChecklistUserRef;
  completedBy: ChecklistUserRef;
}): ChecklistItemDTO {
  return {
    id: item.id,
    leadId: item.leadId,
    ownerId: item.ownerId,
    title: item.title,
    completed: item.completed,
    sequence: item.sequence,
    completedAt: item.completedAt ? item.completedAt.toISOString() : null,
    owner: item.owner,
    completedBy: item.completedBy,
  };
}

export async function listLeadChecklist(leadId: string): Promise<ChecklistItemDTO[]> {
  const items = await prisma.leadChecklistItem.findMany({
    where: { leadId },
    orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
    include: {
      owner: { select: { id: true, name: true, email: true } },
      completedBy: { select: { id: true, name: true, email: true } },
    },
  });
  return items.map(toDto);
}

export async function getChecklistApprovalState(leadId: string): Promise<ChecklistApprovalDTO | null> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: {
      salespersonId: true,
      checklistApproved: true,
      checklistApprovedAt: true,
      checklistApprovedBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!lead) return null;
  return {
    approved: lead.checklistApproved,
    approvedAt: lead.checklistApprovedAt ? lead.checklistApprovedAt.toISOString() : null,
    approvedBy: lead.checklistApprovedBy,
    leadOwnerId: lead.salespersonId,
  };
}

export async function createChecklistItem(
  leadId: string,
  ownerId: string,
  title: string
): Promise<ChecklistItemDTO> {
  const cleanTitle = title.trim();
  if (!cleanTitle) throw new Error("Checklist item title is required");

  const agg = await prisma.leadChecklistItem.aggregate({
    where: { leadId },
    _max: { sequence: true },
  });
  const nextSeq = (agg._max.sequence ?? 0) + 1;

  const [created] = await prisma.$transaction([
    prisma.leadChecklistItem.create({
      data: { leadId, ownerId, title: cleanTitle, sequence: nextSeq },
      include: {
        owner: { select: { id: true, name: true, email: true } },
        completedBy: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);

  return toDto(created);
}

export async function updateChecklistItem(
  leadId: string,
  itemId: string,
  actorId: string,
  leadSalespersonId: string | null,
  patch: { completed?: boolean; title?: string }
): Promise<{ status: "ok"; item: ChecklistItemDTO } | { status: "not_found" } | { status: "forbidden" }> {
  const existing = await prisma.leadChecklistItem.findFirst({
    where: { id: itemId, leadId },
    select: { id: true, ownerId: true },
  });
  if (!existing) return { status: "not_found" };

  if (!canManageChecklistItem(actorId, existing.ownerId, leadSalespersonId)) {
    return { status: "forbidden" };
  }

  const data: Record<string, unknown> = {};
  if (typeof patch.title === "string") {
    const clean = patch.title.trim();
    if (!clean) throw new Error("Checklist item title cannot be empty");
    data.title = clean;
  }
  if (typeof patch.completed === "boolean") {
    data.completed = patch.completed;
    data.completedById = patch.completed ? actorId : null;
    data.completedAt = patch.completed ? new Date() : null;
  }

  const [updated] = await prisma.$transaction([
    prisma.leadChecklistItem.update({
      where: { id: itemId },
      data,
      include: {
        owner: { select: { id: true, name: true, email: true } },
        completedBy: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);

  return { status: "ok", item: toDto(updated) };
}

export async function deleteChecklistItem(
  leadId: string,
  itemId: string,
  actorId: string,
  leadSalespersonId: string | null
): Promise<"ok" | "not_found" | "forbidden"> {
  const existing = await prisma.leadChecklistItem.findFirst({
    where: { id: itemId, leadId },
    select: { id: true, ownerId: true },
  });
  if (!existing) return "not_found";

  if (!canManageChecklistItem(actorId, existing.ownerId, leadSalespersonId)) {
    return "forbidden";
  }

  await prisma.$transaction([
    prisma.leadChecklistItem.delete({ where: { id: itemId } }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);
  return "ok";
}

export async function setChecklistApproval(
  leadId: string,
  actorId: string,
  approved: boolean
): Promise<{ status: "ok"; approval: ChecklistApprovalDTO } | { status: "not_found" } | { status: "forbidden" }> {
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { id: true, salespersonId: true },
  });
  if (!lead) return { status: "not_found" };

  if (!canApproveChecklist(actorId, lead.salespersonId)) {
    return { status: "forbidden" };
  }

  const updated = await prisma.lead.update({
    where: { id: leadId },
    data: {
      checklistApproved: approved,
      checklistApprovedAt: approved ? new Date() : null,
      checklistApprovedById: approved ? actorId : null,
      updatedAt: new Date(),
    },
    select: {
      salespersonId: true,
      checklistApproved: true,
      checklistApprovedAt: true,
      checklistApprovedBy: { select: { id: true, name: true, email: true } },
    },
  });

  await prisma.message.create({
    data: {
      leadId,
      authorId: actorId,
      type: "SYSTEM",
      body: approved
        ? "<p>Salesperson checklist marked <b>Approved & Finalized</b>.</p>"
        : "<p>Salesperson checklist approval reopened.</p>",
    },
  });

  return {
    status: "ok",
    approval: {
      approved: updated.checklistApproved,
      approvedAt: updated.checklistApprovedAt ? updated.checklistApprovedAt.toISOString() : null,
      approvedBy: updated.checklistApprovedBy,
      leadOwnerId: updated.salespersonId,
    },
  };
}
