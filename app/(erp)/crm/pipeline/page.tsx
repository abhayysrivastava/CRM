import { getCurrentUser, leadScopeWhere, canAssignLead } from "@/lib/rbac";
import { parseSearchParams } from "@/lib/leads/search";
import { getPipeline } from "@/lib/leads/data";
import { getSalespeople, getSavedFilters } from "@/lib/queries/meta";
import { getAccessiblePipelines } from "@/lib/queries/pipelines";
import { ViewShell } from "@/components/crm/ViewShell";
import { KanbanBoard } from "@/components/crm/kanban/KanbanBoard";
import { PipelineSwitcher } from "@/components/crm/PipelineSwitcher";
import { PipelineFilterProvider } from "@/components/crm/PipelineFilterContext";

export const dynamic = "force-dynamic";

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const user = (await getCurrentUser())!;
  const state = parseSearchParams(searchParams);
  const scopeWhere = await leadScopeWhere(user);

  const pipelines = await getAccessiblePipelines(user);
  const requested = typeof searchParams.pipeline === "string" ? searchParams.pipeline : undefined;
  const current =
    (requested && pipelines.find((p) => p.id === requested)) ||
    pipelines.find((p) => p.isDefault) ||
    pipelines[0];

  // Fetch all scoped leads for this pipeline without pre-filtering by salespersonId/checklist
  // so client-side switching and browser Back navigation work instantaneously with zero refresh.
  const serverState = { ...state, salespersonId: undefined, checklist: undefined };

  const [columns, salespeople, savedFilters] = await Promise.all([
    getPipeline(serverState, user.id, scopeWhere, current?.id),
    getSalespeople(),
    getSavedFilters(user.id),
  ]);

  const stages = columns.map((c) => ({ id: c.stage.id, name: c.stage.name }));
  const total = columns.reduce((n, c) => n + c.count, 0);

  return (
    <PipelineFilterProvider
      initialSalesperson={state.salespersonId ?? ""}
      initialChecklist={state.checklist ?? ""}
    >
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
            currentUserId={user.id}
            pipelineId={current?.id ?? ""}
          />
        </ViewShell>
      </div>
    </PipelineFilterProvider>
  );
}
