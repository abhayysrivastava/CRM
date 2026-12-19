import { prisma } from "@/lib/db";

export type CrmPulse = {
  v: string;
  unread: number;
};

/**
 * Single-round-trip lightweight snapshot for multi-user live sync + navbar unread badge.
 * Combines max updatedAt/createdAt timestamps and row counts across CRM entities
 * so creations, edits, stage moves, and deletions all bump `v` immediately.
 */
export async function getCrmPulse(userId: string): Promise<CrmPulse> {
  const rows = await prisma.$queryRaw<{ v: string; unread: number }[]>`
    SELECT
      CONCAT_WS(
        ':',
        EXTRACT(EPOCH FROM GREATEST(
          COALESCE((SELECT MAX("updatedAt") FROM "Lead"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("updatedAt") FROM "Activity"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("updatedAt") FROM "Stage"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("updatedAt") FROM "Pipeline"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("updatedAt") FROM "CallLog"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("updatedAt") FROM "Meeting"), 'epoch'::timestamptz),
          COALESCE((SELECT MAX("createdAt") FROM "Message"), 'epoch'::timestamptz)
        ))::text,
        (SELECT COUNT(*)::int FROM "Lead"),
        (SELECT COUNT(*)::int FROM "Activity"),
        (SELECT COUNT(*)::int FROM "Stage"),
        (SELECT COUNT(*)::int FROM "Pipeline"),
        (SELECT COUNT(*)::int FROM "Message")
      ) AS v,
      (
        (SELECT COUNT(*)::int FROM "DirectMessage" WHERE "recipientId" = ${userId} AND "readAt" IS NULL)
        +
        (SELECT COUNT(*)::int
         FROM "GroupMessage" gm
         JOIN "ChatGroupMember" cgm ON cgm."groupId" = gm."groupId"
         WHERE cgm."userId" = ${userId}
           AND gm."senderId" <> ${userId}
           AND (cgm."lastReadAt" IS NULL OR gm."createdAt" > cgm."lastReadAt"))
      )::int AS unread
  `;
  return rows[0] ?? { v: "0", unread: 0 };
}
