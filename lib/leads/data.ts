import { prisma } from "@/lib/db";
import { buildWhere, type SearchState } from "./search";
import { activityState, type ActivityState } from "@/lib/ist";
import type { Prisma } from "@prisma/client";

export type LeadCard = {
  id: string;
  name: string;
  institutionName: string;
  stageId: string;
  priority: number;
  expectedRevenue: number;
  color: number;
  calledOn: string | null;
  meetingOn: string | null;
  tags: { id: string; name: string; color: number }[];
  salesperson: { id: string; name: string | null; email: string; image: string | null; color: number } | null;
  activityState: ActivityState;
  activityCount: number;
  checklistTotal: number;
  checklistDone: number;
  checklistApproved: boolean;
  checklistItems: { id: string; ownerId: string | null; title: string; completed: boolean }[];
};

const CARD_SELECT = {
  id: true,
  name: true,
  institutionName: true,
  stageId: true,
  priority: true,
  expectedRevenue: true,
  color: true,
  calledOn: true,
  meetingOn: true,
  checklistApproved: true,
  tags: { select: { id: true, name: true, color: true } },
  salesperson: { select: { id: true, name: true, email: true, image: true, color: true } },
  activities: {
    where: { doneAt: null },
    select: { dueDate: true },
    orderBy: { dueDate: "asc" as const },
  },
  checklistItems: {
    select: { id: true, ownerId: true, title: true, completed: true },
    orderBy: [{ sequence: "asc" as const }, { createdAt: "asc" as const }],
  },
} satisfies Prisma.LeadSelect;

function toCard(l: Prisma.LeadGetPayload<{ select: typeof CARD_SELECT }>): LeadCard {
  // most urgent activity drives the card state
  let state: ActivityState = "none";
  for (const a of l.activities) {
    const s = activityState(a.dueDate);
    if (s === "overdue") { state = "overdue"; break; }
    if (s === "today") state = "today";
    else if (s === "planned" && state === "none") state = "planned";
  }
  return {
    id: l.id,
    name: l.name,
    institutionName: l.institutionName,
    stageId: l.stageId,
    priority: l.priority,
    expectedRevenue: Number(l.expectedRevenue),
    color: l.color,
    calledOn: l.calledOn?.toISOString() ?? null,
    meetingOn: l.meetingOn?.toISOString() ?? null,
    tags: l.tags,
    salesperson: l.salesperson,
    activityState: state,
    activityCount: l.activities.length,
    checklistTotal: l.checklistItems.length,
    checklistDone: l.checklistItems.filter((i) => i.completed).length,
    checklistApproved: l.checklistApproved,
    checklistItems: l.checklistItems,
  };
}

export type PipelineColumn = {
  stage: { id: string; name: string; sequence: number; isWon: boolean; isFolded: boolean; requirements: string | null };
  leads: LeadCard[];
  totalRevenue: number;
  count: number;
  progress: { planned: number; today: number; overdue: number; none: number };
};

export async function getPipeline(
  state: SearchState,
  userId: string,
  scopeWhere?: Prisma.LeadWhereInput,
  pipelineId?: string
): Promise<PipelineColumn[]> {
  const base = buildWhere(state, userId, scopeWhere);
  const stages = await prisma.stage.findMany({
    where: pipelineId ? { pipelineId } : {},
    orderBy: { sequence: "asc" },
  });
  const stageIds = stages.map((s) => s.id);
  // only leads whose stage is in this pipeline
  const where: Prisma.LeadWhereInput = { AND: [base, { stageId: { in: stageIds } }] };
  const leads = await prisma.lead.findMany({
    where,
    select: CARD_SELECT,
    orderBy: { updatedAt: "desc" },
    take: 1000,
  });

  const cards = leads.map(toCard);
  const byStage = new Map<string, LeadCard[]>();
  for (const c of cards) {
    (byStage.get(c.stageId) || byStage.set(c.stageId, []).get(c.stageId)!).push(c);
  }

  return stages.map((stage) => {
    const stageLeads = byStage.get(stage.id) || [];
    const progress = { planned: 0, today: 0, overdue: 0, none: 0 };
    let totalRevenue = 0;
    for (const l of stageLeads) {
      progress[l.activityState]++;
      totalRevenue += l.expectedRevenue;
    }
    return {
      stage: {
        id: stage.id,
        name: stage.name,
        sequence: stage.sequence,
        isWon: stage.isWon,
        isFolded: stage.isFolded,
        requirements: stage.requirements,
      },
      leads: stageLeads,
      totalRevenue,
      count: stageLeads.length,
      progress,
    };
  });
}

export type LeadRow = LeadCard & {
  contactName: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  institutionType: string;
  probability: number;
  createdAt: string;
  stageName: string;
};

export async function getLeadRows(state: SearchState, userId: string, scopeWhere?: Prisma.LeadWhereInput): Promise<LeadRow[]> {
  const where = buildWhere(state, userId, scopeWhere);
  const orderBy: Prisma.LeadOrderByWithRelationInput = state.sort
    ? ({ [state.sort.field]: state.sort.dir } as Prisma.LeadOrderByWithRelationInput)
    : { updatedAt: "desc" };

  const leads = await prisma.lead.findMany({
    where,
    orderBy,
    take: 2000,
    select: {
      ...CARD_SELECT,
      contactName: true,
      email: true,
      phone: true,
      city: true,
      institutionType: true,
      probability: true,
      createdAt: true,
      stage: { select: { name: true } },
    },
  });

  return leads.map((l) => ({
    ...toCard(l),
    contactName: l.contactName,
    email: l.email,
    phone: l.phone,
    city: l.city,
    institutionType: l.institutionType,
    probability: l.probability,
    createdAt: l.createdAt.toISOString(),
    stageName: l.stage.name,
  }));
}
