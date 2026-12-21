import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { authorizeCron } from "@/lib/cron";
import { runAutomations } from "@/lib/automation/engine";
import { sendUpcomingMeetingReminders } from "@/lib/services/meetingReminders";
import { processSyncQueue } from "@/lib/sync/queue";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const unauth = authorizeCron(req);
  if (unauth) return unauth;

  // Inactivity: active leads with no activity/message for 7+ days.
  const cutoff = new Date(Date.now() - 7 * 86400000);
  const stale = await prisma.lead.findMany({
    where: {
      active: true,
      wonAt: null,
      OR: [{ lastActivityAt: { lt: cutoff } }, { lastActivityAt: null }],
    },
    take: 200,
  });

  let fired = 0;
  for (const lead of stale) {
    // skip if an open activity already exists
    const openCount = await prisma.activity.count({ where: { leadId: lead.id, doneAt: null } });
    if (openCount > 0) continue;

    const days = lead.lastActivityAt
      ? Math.floor((Date.now() - lead.lastActivityAt.getTime()) / 86400000)
      : 999;
    await runAutomations({
      kind: "ON_INACTIVITY_DAYS",
      lead,
      actorId: lead.salespersonId || lead.id,
      days,
    });
    fired++;
  }

  const queue = await processSyncQueue();
  const meetingReminders = await sendUpcomingMeetingReminders();
  return NextResponse.json({ ok: true, staleChecked: stale.length, fired, queue, meetingReminders });
}
