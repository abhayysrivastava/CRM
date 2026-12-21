import { notFound } from "next/navigation";
import { getCurrentUser, resolveScope, scopeLeadWhere, canTransferLead, canManageChecklist } from "@/lib/rbac";
import { getLeadDetail, getNeighbors } from "@/lib/leads/detail";
import { parseSearchParams } from "@/lib/leads/search";
import { getSalespeople, getTagsLite } from "@/lib/queries/meta";
import { prisma } from "@/lib/db";
import { LeadForm } from "@/components/crm/form/LeadForm";

export const dynamic = "force-dynamic";

export default async function LeadFormPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const user = (await getCurrentUser())!;
  const detail = await getLeadDetail(params.id);
  if (!detail) notFound();

  // Visibility scope: may only open a lead that falls within the user's scope.
  const scope = await resolveScope(user);
  if (!scope.all && !scope.userIds.includes(detail.lead.salespersonId ?? "")) notFound();
  const scopeWhere = scopeLeadWhere(scope);

  const state = parseSearchParams(searchParams);
  // Stages shown in the status bar are those of the lead's OWN pipeline.
  const leadStage = await prisma.stage.findUnique({
    where: { id: detail.lead.stageId },
    select: { pipelineId: true },
  });
  const [salespeople, tags, stages, templates, neighbors] = await Promise.all([
    getSalespeople(),
    getTagsLite(),
    prisma.stage.findMany({
      where: leadStage?.pipelineId ? { pipelineId: leadStage.pipelineId } : {},
      orderBy: { sequence: "asc" },
      select: { id: true, name: true, isWon: true },
    }),
    prisma.emailTemplate.findMany({ orderBy: { name: "asc" } }),
    getNeighbors(state, user.id, params.id, scopeWhere),
  ]);

  const queryString = new URLSearchParams(
    Object.entries(searchParams).flatMap(([k, v]) =>
      v == null ? [] : Array.isArray(v) ? v.map((x) => [k, x] as [string, string]) : [[k, v] as [string, string]]
    )
  ).toString();

  return (
    <LeadForm
      detail={detail}
      meta={{ stages, salespeople, tags, templates }}
      meId={user.id}
      isAdmin={canTransferLead(user.role)}
      canEditChecklist={canManageChecklist(user.role)}
      neighbors={neighbors}
      queryString={queryString}
    />
  );
}
