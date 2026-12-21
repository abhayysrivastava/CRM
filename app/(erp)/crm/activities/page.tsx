import Link from "next/link";
import { redirect } from "next/navigation";
import { Phone, Mail, Users, CheckSquare, RotateCw } from "lucide-react";
import { getCurrentUser, leadScopeWhere, hasExecPortal, canViewTeam, resolveScope } from "@/lib/rbac";
import { getPersonalMetrics } from "@/lib/queries/personalMetrics";
import { PersonalMetricsWidget } from "@/components/crm/PersonalMetricsWidget";
import { prisma } from "@/lib/db";
import { parseSearchParams, buildWhere } from "@/lib/leads/search";
import { getStagesLite, getSalespeople, getSavedFilters } from "@/lib/queries/meta";
import { activityState, formatIST, ACTIVITY_STATE_COLOR } from "@/lib/ist";
import { ViewShell } from "@/components/crm/ViewShell";
import { Hl } from "@/components/brand/Highlight";
import type { ActivityType } from "@prisma/client";

export const dynamic = "force-dynamic";

const COLS: ActivityType[] = ["CALL", "EMAIL", "MEETING", "TODO", "FOLLOW_UP"];
const COL_LABEL: Record<ActivityType, string> = {
  CALL: "Call", EMAIL: "Email", MEETING: "Meeting", TODO: "To-Do", FOLLOW_UP: "Follow-up",
};
const COL_META: Record<ActivityType, { color: string; tint: string; Icon: typeof Phone }> = {
  CALL: { color: "#0EA5E9", tint: "#e5f2fe", Icon: Phone },
  EMAIL: { color: "#EC4899", tint: "#fdecf5", Icon: Mail },
  MEETING: { color: "#F59E0B", tint: "#fef3dd", Icon: Users },
  TODO: { color: "#10B981", tint: "#e4f8ee", Icon: CheckSquare },
  FOLLOW_UP: { color: "#14B8A6", tint: "#defaf4", Icon: RotateCw },
};
const STATE_LABEL: Record<string, string> = { overdue: "Overdue", today: "Due today", planned: "Planned" };

export default async function ActivitiesPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const user = (await getCurrentUser())!;
  if (hasExecPortal(user.role)) redirect("/crm/team");
  const state = parseSearchParams(searchParams);
  const scopeWhere = await leadScopeWhere(user);
  const where = buildWhere(state, user.id, scopeWhere);

  const scope = await resolveScope(user);
  const showTeamFilter = canViewTeam(user.role);

  const [leads, stages, salespeople, savedFilters, personalMetrics, teamMembers] = await Promise.all([
    prisma.lead.findMany({
      where: { ...where, activities: { some: { doneAt: null } } },
      select: {
        id: true,
        name: true,
        institutionName: true,
        activities: { where: { doneAt: null }, select: { type: true, dueDate: true } },
      },
      take: 500,
    }),
    getStagesLite(),
    getSalespeople(),
    getSavedFilters(user.id),
    getPersonalMetrics(user.id, "today"),
    showTeamFilter
      ? prisma.user.findMany({
          where: scope.all ? {} : { id: { in: scope.userIds } },
          select: { id: true, name: true, email: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve(undefined),
  ]);

  const colTotals: Record<string, number> = { CALL: 0, EMAIL: 0, MEETING: 0, TODO: 0, FOLLOW_UP: 0 };
  const stateTotals = { overdue: 0, today: 0, planned: 0 };

  const rows = leads.map((l) => {
    const cells: Record<string, { count: number; due: Date; state: string } | null> = {};
    for (const col of COLS) {
      const items = l.activities.filter((a) => a.type === col);
      if (items.length === 0) { cells[col] = null; continue; }
      const soonest = items.reduce((m, a) => (a.dueDate < m ? a.dueDate : m), items[0].dueDate);
      const state = activityState(soonest);
      cells[col] = { count: items.length, due: soonest, state };
      colTotals[col] += items.length;
      if (state in stateTotals) stateTotals[state as keyof typeof stateTotals] += items.length;
    }
    return { id: l.id, name: l.name || l.institutionName, institution: l.institutionName, cells };
  });

  const grandTotal = Object.values(colTotals).reduce((a, b) => a + b, 0);

  return (
    <ViewShell
      breadcrumb="Activities"
      state={state}
      currentView="activity"
      total={rows.length}
      savedFilters={savedFilters}
      stages={stages}
      salespeople={salespeople}
    >
      <div className="h-full overflow-auto p-4 md:p-6">
        <PersonalMetricsWidget
          initialMetrics={personalMetrics}
          currentUserId={user.id}
          teamMembers={teamMembers}
        />
        {/* Header + legend */}
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-gray-900">Your <Hl>Activities</Hl></h1>
            <p className="mt-0.5 text-sm font-medium text-gray-500">
              {grandTotal} planned {grandTotal === 1 ? "activity" : "activities"} across {rows.length}{" "}
              {rows.length === 1 ? "opportunity" : "opportunities"}
            </p>
          </div>
          <div className="flex items-center gap-4 text-sm font-semibold text-gray-600">
            {(["overdue", "today", "planned"] as const).map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: ACTIVITY_STATE_COLOR[s] }} />
                {STATE_LABEL[s]}
                <span className="text-gray-400">· {stateTotals[s]}</span>
              </span>
            ))}
          </div>
        </div>

        <div className="o-card overflow-hidden p-0">
          <table className="w-full border-collapse text-base">
            <thead>
              <tr className="bg-[#e9eefb]">
                <th className="border-b-[1.5px] border-[#d5e1f2] px-4 py-3 text-left font-display text-xs font-extrabold uppercase tracking-wide text-gray-500">
                  Opportunity
                </th>
                {COLS.map((c) => {
                  const { color, tint, Icon } = COL_META[c];
                  return (
                    <th key={c} className="border-b-[1.5px] border-[#d5e1f2] px-3 py-3 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span
                          className="flex h-7 w-7 items-center justify-center rounded-full"
                          style={{ background: tint, color }}
                        >
                          <Icon size={15} strokeWidth={2.4} />
                        </span>
                        <span className="font-display text-xs font-extrabold text-gray-600">{COL_LABEL[c]}</span>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="group border-b border-[#e3eaf6] transition-colors last:border-0 hover:bg-[#eef3fc]">
                  <td className="px-4 py-3">
                    <Link href={`/crm/leads/${r.id}`} className="block">
                      <span className="font-bold text-gray-900 group-hover:text-brand">{r.name}</span>
                      {r.institution && r.institution !== r.name && (
                        <span className="block text-sm font-medium text-gray-400">{r.institution}</span>
                      )}
                    </Link>
                  </td>
                  {COLS.map((c) => {
                    const cell = r.cells[c];
                    return (
                      <td key={c} className="px-3 py-3 text-center align-middle">
                        {cell ? (
                          <Link
                            href={`/crm/leads/${r.id}`}
                            className="inline-flex flex-col items-center gap-1"
                            title={`${STATE_LABEL[cell.state] ?? ""} · due ${formatIST(cell.due, "dd MMM")}`}
                          >
                            <span
                              className="flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white shadow-sm ring-2 ring-white transition-transform group-hover:scale-105"
                              style={{ background: ACTIVITY_STATE_COLOR[cell.state as never] }}
                            >
                              {cell.count}
                            </span>
                            <span className="text-[11px] font-semibold text-gray-400">{formatIST(cell.due, "dd MMM")}</span>
                          </Link>
                        ) : (
                          <span className="inline-block h-1 w-1 rounded-full bg-gray-200" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {rows.length === 0 && (
                <tr>
                  <td colSpan={COLS.length + 1} className="py-20 text-center">
                    <div className="font-display text-lg font-extrabold text-gray-500">All caught up 🎉</div>
                    <div className="mt-1 text-sm font-medium text-gray-400">No planned activities right now.</div>
                  </td>
                </tr>
              )}
            </tbody>
            {rows.length > 0 && (
              <tfoot>
                <tr className="bg-[#f4f8fd]">
                  <td className="border-t-[1.5px] border-[#d5e1f2] px-4 py-2.5 font-display text-sm font-extrabold text-gray-700">
                    Total
                  </td>
                  {COLS.map((c) => (
                    <td key={c} className="border-t-[1.5px] border-[#d5e1f2] px-3 py-2.5 text-center">
                      <span className="font-display text-sm font-extrabold" style={{ color: COL_META[c].color }}>
                        {colTotals[c] || "—"}
                      </span>
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </ViewShell>
  );
}
