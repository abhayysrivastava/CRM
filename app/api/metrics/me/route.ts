import { NextRequest, NextResponse } from "next/server";
import { AuthError, canViewTeam, requireUser, resolveScope } from "@/lib/rbac";
import { getPersonalMetrics, parseMetricsPeriod } from "@/lib/queries/personalMetrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const period = parseMetricsPeriod(req.nextUrl.searchParams.get("period"));
    const requestedUserId = req.nextUrl.searchParams.get("userId")?.trim() || user.id;

    if (requestedUserId !== user.id) {
      if (!canViewTeam(user.role)) {
        return NextResponse.json(
          { error: "Forbidden: You can only view your own activity metrics." },
          { status: 403 }
        );
      }
      const scope = await resolveScope(user);
      if (!scope.all && !scope.userIds.includes(requestedUserId)) {
        return NextResponse.json(
          { error: "Forbidden: User is outside your team scope." },
          { status: 403 }
        );
      }
    }

    const metrics = await getPersonalMetrics(requestedUserId, period);
    return NextResponse.json({ ok: true, metrics });
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json({ error: err.message }, { status: 401 });
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load personal metrics" },
      { status: 500 }
    );
  }
}
