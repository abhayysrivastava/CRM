import { prisma } from "@/lib/db";
import { buildWhere, type SearchState } from "./search";
import type { Prisma } from "@prisma/client";

export async function getLeadDetail(id: string) {
  const lead = await prisma.lead.findUnique({
    where: { id },
    include: {
      stage: true,
      salesperson: { select: { id: true, name: true, email: true, image: true, color: true } },
      calledBy: { select: { id: true, name: true, email: true } },
      tags: { select: { id: true, name: true, color: true } },
      followers: { include: { user: { select: { id: true, name: true, email: true, image: true, color: true } } } },
      activities: {
        include: { assignedTo: { select: { id: true, name: true, email: true } } },
        orderBy: { dueDate: "asc" },
      },
      callLogs: {
        include: { calledBy: { select: { name: true, email: true } } },
        orderBy: { calledAt: "desc" },
      },
      meetings: { orderBy: { start: "desc" } },
      checklistItems: {
        include: {
          owner: { select: { id: true, name: true, email: true } },
          completedBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: [{ sequence: "asc" }, { createdAt: "asc" }],
      },
      messages: {
        include: { author: { select: { id: true, name: true, email: true, image: true, color: true } } },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  if (!lead) return null;

  const emailCount = lead.messages.filter((m) => m.type === "EMAIL_OUT" || m.type === "EMAIL_IN").length;
  const callCount = lead.callLogs.length;
  const meetingCount = lead.meetings.filter((m) => m.status !== "CANCELLED").length;

  return { lead, counts: { emailCount, callCount, meetingCount } };
}

export type LeadDetail = NonNullable<Awaited<ReturnType<typeof getLeadDetail>>>;

/** Prev/next record ids within the current search ordering. */
export async function getNeighbors(
  state: SearchState,
  userId: string,
  currentId: string,
  scopeWhere?: Prisma.LeadWhereInput
): Promise<{ prevId: string | null; nextId: string | null; index: number; total: number }> {
  const where = buildWhere(state, userId, scopeWhere);
  const orderBy: Prisma.LeadOrderByWithRelationInput = state.sort
    ? ({ [state.sort.field]: state.sort.dir } as Prisma.LeadOrderByWithRelationInput)
    : { updatedAt: "desc" };
  const ids = (await prisma.lead.findMany({ where, orderBy, select: { id: true }, take: 2000 })).map((l) => l.id);
  const idx = ids.indexOf(currentId);
  return {
    prevId: idx > 0 ? ids[idx - 1] : null,
    nextId: idx >= 0 && idx < ids.length - 1 ? ids[idx + 1] : null,
    index: idx,
    total: ids.length,
  };
}
