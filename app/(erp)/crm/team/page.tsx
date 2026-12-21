import { redirect } from "next/navigation";
import { getCurrentUser, resolveScope, canViewTeam, hasExecPortal, isExecutive } from "@/lib/rbac";
import { getTeamStats, getTeamLeads } from "@/lib/queries/team";
import { getExecDashboard } from "@/lib/queries/executive";
import { isExecPeriod, type ExecPeriod } from "@/lib/periods";
import { getStagesLite, getSalespeople } from "@/lib/queries/meta";
import { prisma } from "@/lib/db";
import { TeamStats } from "@/components/crm/TeamStats";
import { ExecutivePortal } from "@/components/crm/ExecutivePortal";
import { PersonalMetricsWidget } from "@/components/crm/PersonalMetricsWidget";
import { getPersonalMetrics } from "@/lib/queries/personalMetrics";

export const dynamic = "force-dynamic";

export default async function TeamPage({
  searchParams,
}: {
  searchParams: { period?: string };
}) {
  const user = (await getCurrentUser())!;
  if (!canViewTeam(user.role)) redirect("/crm/pipeline");

  const scope = await resolveScope(user);

  const [personalMetrics, scopedMembers] = await Promise.all([
    getPersonalMetrics(user.id, "today"),
    prisma.user.findMany({
      where: scope.all ? {} : { id: { in: scope.userIds } },
      select: { id: true, name: true, email: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // CEO & COO get the redesigned activity portal with the period switch.
  if (hasExecPortal(user.role)) {
    const period: ExecPeriod = isExecPeriod(searchParams?.period) ? searchParams.period : "monthly";
    const [dashboard, peopleLeads, stages, salespeople, team] = await Promise.all([
      getExecDashboard(scope, period),
      getTeamLeads(scope),
      getStagesLite(),
      getSalespeople(),
      user.teamId
        ? prisma.team.findUnique({ where: { id: user.teamId }, select: { name: true } })
        : Promise.resolve(null),
    ]);
    const isCeo = isExecutive(user.role);
    const title = isCeo ? "Executive" : "Team";
    const scopeLabel = scope.all ? "All offices, company-wide" : (team?.name ?? "Your office");
    return (
      <div className="h-full overflow-auto p-4 md:p-6">
        <PersonalMetricsWidget
          initialMetrics={personalMetrics}
          currentUserId={user.id}
          teamMembers={scopedMembers}
        />
        <ExecutivePortal
          dashboard={dashboard}
          title={title}
          scopeLabel={scopeLabel}
          isCeo={isCeo}
          stages={stages}
          salespeople={salespeople}
          peopleLeads={peopleLeads}
        />
      </div>
    );
  }

  // Manager / Team Lead keep the won–lost performance view.
  const [stats, people] = await Promise.all([getTeamStats(scope), getTeamLeads(scope)]);
  return (
    <div className="h-full overflow-auto p-4 md:p-6">
      <PersonalMetricsWidget
        initialMetrics={personalMetrics}
        currentUserId={user.id}
        teamMembers={scopedMembers}
      />
      <TeamStats stats={stats} people={people} />
    </div>
  );
}
