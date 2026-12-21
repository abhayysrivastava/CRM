import { getCurrentUser, leadScopeWhere, canManageChecklist, canAssignLead } from "@/lib/rbac";
import { parseSearchParams } from "@/lib/leads/search";
import { getPipeline } from "@/lib/leads/data";
import { getSalespeople, getSavedFilters } from "@/lib/queries/meta";
import { getAccessiblePipelines } from "@/lib/queries/pipelines";
import { ViewShell } from "@/components/crm/ViewShell";
import { KanbanBoard } from "@/components/crm/kanban/KanbanBoard";
import { PipelineSwitcher } from "@/components/crm/PipelineSwitcher";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  // CEO / COO reach this board to inspect any user's pipeline deeply via the
  // switcher (their scope resolves to "all"); they are no longer redirected away.
  const user = (await getCurrentUser())!;
  const state = parseSearchParams(searchParams);
  const scopeWhere = await leadScopeWhere(user);

  const pipelines = await getAccessiblePipelines(user);
  const requested = typeof searchParams.pipeline === "string" ? searchParams.pipeline : undefined;
  const current =
    (requested && pipelines.find((p) => p.id === requested)) ||
    pipelines.find((p) => p.isDefault) ||
    pipelines[0];

  const [columns, salespeople, savedFilters] = await Promise.all([
    getPipeline(state, user.id, scopeWhere, current?.id),
    getSalespeople(),
    getSavedFilters(user.id),
  ]);

  const stages = columns.map((c) => ({ id: c.stage.id, name: c.stage.name }));
  const total = columns.reduce((n, c) => n + c.count, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {current && <PipelineSwitcher current={current} pipelines={pipelines} salespeople={salespeople} />}
      <ViewShell
        breadcrumb="Pipeline"
        state={state}
        currentView="kanban"
        total={total}
        savedFilters={savedFilters}
        stages={stages}
        salespeople={salespeople}
        canAssign={canAssignLead(user.role)}
      >
        <KanbanBoard
          columns={columns}
          salespeople={salespeople}
          isAdmin={!!current?.canEdit}
          canEditChecklist={canManageChecklist(user.role)}
          pipelineId={current?.id ?? ""}
        />
      </ViewShell>
    </div>
  );
}
