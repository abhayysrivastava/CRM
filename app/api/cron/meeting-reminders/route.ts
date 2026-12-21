import { NextRequest, NextResponse } from "next/server";
import { authorizeCron } from "@/lib/cron";
import { sendUpcomingMeetingReminders } from "@/lib/services/meetingReminders";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const unauth = authorizeCron(req);
  if (unauth) return unauth;

  const result = await sendUpcomingMeetingReminders();
  return NextResponse.json({ ok: true, ...result });
}
