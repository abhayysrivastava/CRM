import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { prisma } from "@/lib/db";
import { APP_TZ } from "@/lib/ist";

export type MetricsPeriod = "today" | "week" | "month" | "all";

export type PersonalMetrics = {
  userId: string;
  period: MetricsPeriod;
  callsTotal: number;
  callsConnected: number;
  emailsSent: number;
  emailsReceived: number;
  emailsConnected: number;
};

export function parseMetricsPeriod(raw?: string | null): MetricsPeriod {
  if (raw === "today" || raw === "week" || raw === "month" || raw === "all") return raw;
  return "today";
}

function periodStartUtc(period: MetricsPeriod): Date | null {
  if (period === "all") return null;
  const now = new Date();
  const ymd = formatInTimeZone(now, APP_TZ, "yyyy-MM-dd");
  if (period === "today") {
    return fromZonedTime(`${ymd}T00:00:00`, APP_TZ);
  }
  if (period === "month") {
    return fromZonedTime(`${ymd.slice(0, 7)}-01T00:00:00`, APP_TZ);
  }
  // week: Monday 00:00 IST
  const isoDow = Number(formatInTimeZone(now, APP_TZ, "i")); // 1..7 (Mon..Sun)
  const monday = new Date(fromZonedTime(`${ymd}T00:00:00`, APP_TZ).getTime() - (isoDow - 1) * 86400_000);
  return monday;
}

/**
 * Compute Call Count and Connected Email Count strictly scoped to `targetUserId`.
 */
export async function getPersonalMetrics(
  targetUserId: string,
  period: MetricsPeriod = "today"
): Promise<PersonalMetrics> {
  const since = periodStartUtc(period);
  const target = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { email: true },
  });
  const email = target?.email || "";

  const [callsTotal, callsConnected, emailsSent, emailsReceived] = await Promise.all([
    prisma.callLog.count({
      where: {
        calledById: targetUserId,
        ...(since ? { calledAt: { gte: since } } : {}),
      },
    }),
    prisma.callLog.count({
      where: {
        calledById: targetUserId,
        outcome: "CONNECTED",
        ...(since ? { calledAt: { gte: since } } : {}),
      },
    }),
    prisma.message.count({
      where: {
        authorId: targetUserId,
        type: "EMAIL_OUT",
        ...(since ? { createdAt: { gte: since } } : {}),
      },
    }),
    prisma.message.count({
      where: {
        type: "EMAIL_IN",
        ...(since ? { createdAt: { gte: since } } : {}),
        OR: [
          { lead: { salespersonId: targetUserId } },
          ...(email ? [{ toEmails: { has: email } }, { ccEmails: { has: email } }] : []),
        ],
      },
    }),
  ]);

  return {
    userId: targetUserId,
    period,
    callsTotal,
    callsConnected,
    emailsSent,
    emailsReceived,
    emailsConnected: emailsSent + emailsReceived,
  };
}
