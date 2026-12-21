import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { authorizeCron } from "@/lib/cron";
import { syncCalendarForUser } from "@/lib/sync/calendar";
import { sendUpcomingMeetingReminders } from "@/lib/services/meetingReminders";
import { processSyncQueue } from "@/lib/sync/queue";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const unauth = authorizeCron(req);
  if (unauth) return unauth;

  const users = await prisma.user.findMany({
    where: { calendarConnected: true, needsReconnect: false },
    select: { id: true },
  });

  const results: Record<string, number | string> = {};
  for (const u of users) {
    try {
      results[u.id] = await syncCalendarForUser(u.id);
    } catch (e) {
      results[u.id] = e instanceof Error ? e.message : "error";
    }
  }

  const queue = await processSyncQueue();
  const meetingReminders = await sendUpcomingMeetingReminders();
  return NextResponse.json({ ok: true, users: users.length, results, queue, meetingReminders });
}
