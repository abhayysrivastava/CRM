import { prisma } from "@/lib/db";

export const DEFAULT_CHECKLIST_TITLES = [
  "Contact verified",
  "Requirement discovery done",
  "Demo / meeting scheduled",
  "Commercial proposal shared",
  "Decision maker engaged",
] as const;

export type ChecklistItemDTO = {
  id: string;
  leadId: string;
  title: string;
  completed: boolean;
  sequence: number;
  completedAt: string | null;
  completedBy: { id: string; name: string | null; email: string } | null;
};

export async function ensureDefaultChecklist(leadId: string): Promise<void> {
  const existing = await prisma.leadChecklistItem.count({ where: { leadId } });
  if (existing > 0) return;
  await prisma.leadChecklistItem.createMany({
    data: DEFAULT_CHECKLIST_TITLES.map((title, idx) => ({
      leadId,
      title,
      sequence: idx + 1,
      completed: false,
    })),
  });
}

function toDto(item: {
  id: string;
  leadId: string;
  title: string;
  completed: boolean;
  sequence: number;
  completedAt: Date | null;
  completedBy: { id: string; name: string | null; email: string } | null;
}): ChecklistItemDTO {
  return {
    id: item.id,
    leadId: item.leadId,
    title: item.title,
    completed: item.completed,
    sequence: item.sequence,
    completedAt: item.completedAt ? item.completedAt.toISOString() : null,
    completedBy: item.completedBy,
  };
}

export async function listLeadChecklist(leadId: string): Promise<ChecklistItemDTO[]> {
  const items = await prisma.leadChecklistItem.findMany({
    where: { leadId },
    orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
    include: { completedBy: { select: { id: true, name: true, email: true } } },
  });
  return items.map(toDto);
}

export async function createChecklistItem(leadId: string, title: string): Promise<ChecklistItemDTO> {
  const cleanTitle = title.trim();
  if (!cleanTitle) throw new Error("Checklist item title is required");

  const agg = await prisma.leadChecklistItem.aggregate({
    where: { leadId },
    _max: { sequence: true },
  });
  const nextSeq = (agg._max.sequence ?? 0) + 1;

  const [created] = await prisma.$transaction([
    prisma.leadChecklistItem.create({
      data: { leadId, title: cleanTitle, sequence: nextSeq },
      include: { completedBy: { select: { id: true, name: true, email: true } } },
    }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);

  return toDto(created);
}

export async function updateChecklistItem(
  leadId: string,
  itemId: string,
  actorId: string,
  patch: { completed?: boolean; title?: string }
): Promise<ChecklistItemDTO | null> {
  const existing = await prisma.leadChecklistItem.findFirst({
    where: { id: itemId, leadId },
    select: { id: true },
  });
  if (!existing) return null;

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
      include: { completedBy: { select: { id: true, name: true, email: true } } },
    }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);

  return toDto(updated);
}

export async function deleteChecklistItem(leadId: string, itemId: string): Promise<boolean> {
  const existing = await prisma.leadChecklistItem.findFirst({
    where: { id: itemId, leadId },
    select: { id: true },
  });
  if (!existing) return false;

  await prisma.$transaction([
    prisma.leadChecklistItem.delete({ where: { id: itemId } }),
    prisma.lead.update({ where: { id: leadId }, data: { updatedAt: new Date() } }),
  ]);
  return true;
}
