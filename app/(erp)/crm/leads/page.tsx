import { redirect } from "next/navigation";
import { getCurrentUser, leadScopeWhere, hasExecPortal, canAssignLead } from "@/lib/rbac";
import { parseSearchParams } from "@/lib/leads/search";
import { getLeadRows } from "@/lib/leads/data";
import { getSalespeople, getSavedFilters, getTagsLite } from "@/lib/queries/meta";
import { getDefaultPipelineStages } from "@/lib/queries/pipelines";
import { ViewShell } from "@/components/crm/ViewShell";
import { ListView } from "@/components/crm/list/ListView";

export const dynamic = "force-dynamic";

export default async function LeadsListPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const user = (await getCurrentUser())!;
  if (hasExecPortal(user.role)) redirect("/crm/team");
  const state = parseSearchParams(searchParams);
  const scopeWhere = await leadScopeWhere(user);

  const [rows, defaultPipeline, salespeople, savedFilters, tags] = await Promise.all([
    getLeadRows(state, user.id, scopeWhere),
    getDefaultPipelineStages(),
    getSalespeople(),
    getSavedFilters(user.id),
    getTagsLite(),
  ]);
  const stages = defaultPipeline.stages;

  const canAssign = canAssignLead(user.role);

  return (
    <ViewShell
      breadcrumb="Leads"
      state={state}
      currentView="list"
      total={rows.length}
      savedFilters={savedFilters}
      stages={stages}
      salespeople={salespeople}
      canAssign={canAssign}
    >
      <ListView rows={rows} groupBy={state.groupBy} meta={{ stages, salespeople, tags }} canAssign={canAssign} />
    </ViewShell>
  );
}
