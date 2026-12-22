import { prisma } from "@/lib/db";

export type PulseMessage = {
  id: string;
  kind: "dm" | "group";
  targetId: string;
  title: string;
  preview: string;
  createdAt: string;
};

export type PulseUpdate = {
  id: string;
  leadId: string;
  title: string;
  preview: string;
  createdAt: string;
};

export type CrmPulse = {
  v: string;
  unread: number;
  latestMsg: PulseMessage | null;
  latestUpdate: PulseUpdate | null;
};

function stripHtml(html: string): string {
  return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * Lightweight snapshot for multi-user live sync, navbar unread badge, and
 * strictly user-scoped toast/sound/browser push notifications.
 * Personal notifications ONLY trigger for:
 *  - DMs / group chats the user participates in
 *  - Leads explicitly assigned to the user (salespersonId === userId)
 *  - Meetings on leads where the user is organizer/attendee
 *  - Explicit @mentions of the user's name/email
 */
export async function getCrmPulse(userId: string): Promise<CrmPulse> {
  const me = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, name: true },
  });

  const relevanceClauses: Array<Record<string, unknown>> = [
    { lead: { salespersonId: userId } },
    {
      lead: {
        meetings: {
          some: {
            status: { not: "CANCELLED" },
            OR: [
              { organizerId: userId },
              ...(me?.email ? [{ attendees: { has: me.email } }] : []),
            ],
          },
        },
      },
    },
  ];
  if (me?.email) {
    relevanceClauses.push({ body: { contains: `@${me.email}`, mode: "insensitive" } });
  }
  if (me?.name && me.name.trim().length >= 2) {
    relevanceClauses.push({ body: { contains: `@${me.name.trim()}`, mode: "insensitive" } });
  }

  const [summaryRows, latestDm, latestGroup, latestActivityMsg] = await Promise.all([
    prisma.$queryRaw<{ v: string; unread: number }[]>`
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
            COALESCE((SELECT MAX("updatedAt") FROM "LeadChecklistItem"), 'epoch'::timestamptz),
            COALESCE((SELECT MAX("updatedAt") FROM "User"), 'epoch'::timestamptz),
            COALESCE((SELECT MAX("createdAt") FROM "Message"), 'epoch'::timestamptz)
          ))::text,
          (SELECT COUNT(*)::int FROM "Lead"),
          (SELECT COUNT(*)::int FROM "Activity"),
          (SELECT COUNT(*)::int FROM "Stage"),
          (SELECT COUNT(*)::int FROM "Pipeline"),
          (SELECT COUNT(*)::int FROM "LeadChecklistItem"),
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
    `,
    prisma.directMessage.findFirst({
      where: { recipientId: userId, readAt: null },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        senderId: true,
        body: true,
        fileName: true,
        createdAt: true,
        sender: { select: { name: true, email: true } },
      },
    }),
    prisma.$queryRaw<
      {
        id: string;
        groupId: string;
        groupName: string;
        senderName: string;
        body: string;
        fileName: string | null;
        createdAt: Date;
      }[]
    >`
      SELECT
        gm."id",
        gm."groupId",
        cg."name" AS "groupName",
        COALESCE(u."name", u."email", 'Someone') AS "senderName",
        gm."body",
        gm."fileName",
        gm."createdAt"
      FROM "GroupMessage" gm
      JOIN "ChatGroupMember" cgm ON cgm."groupId" = gm."groupId"
      JOIN "ChatGroup" cg ON cg."id" = gm."groupId"
      LEFT JOIN "User" u ON u."id" = gm."senderId"
      WHERE cgm."userId" = ${userId}
        AND gm."senderId" <> ${userId}
        AND (cgm."lastReadAt" IS NULL OR gm."createdAt" > cgm."lastReadAt")
      ORDER BY gm."createdAt" DESC
      LIMIT 1
    `,
    prisma.message.findFirst({
      where: {
        AND: [
          { OR: [{ authorId: { not: userId } }, { authorId: null }] },
          { lead: { active: true } },
          { OR: relevanceClauses as never },
        ],
      },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        leadId: true,
        subject: true,
        body: true,
        createdAt: true,
        author: { select: { name: true, email: true } },
        lead: { select: { institutionName: true, name: true } },
      },
    }),
  ]);

  const gm = latestGroup[0];
  let latestMsg: PulseMessage | null = null;
  if (latestDm && (!gm || latestDm.createdAt >= gm.createdAt)) {
    latestMsg = {
      id: `dm:${latestDm.id}`,
      kind: "dm",
      targetId: latestDm.senderId,
      title: latestDm.sender.name || latestDm.sender.email,
      preview: latestDm.body?.trim() || (latestDm.fileName ? `📎 ${latestDm.fileName}` : "New message"),
      createdAt: latestDm.createdAt.toISOString(),
    };
  } else if (gm) {
    latestMsg = {
      id: `grp:${gm.id}`,
      kind: "group",
      targetId: gm.groupId,
      title: `${gm.senderName} · ${gm.groupName}`,
      preview: gm.body?.trim() || (gm.fileName ? `📎 ${gm.fileName}` : "New group message"),
      createdAt: new Date(gm.createdAt).toISOString(),
    };
  }

  const latestUpdate: PulseUpdate | null = latestActivityMsg
    ? {
        id: `upd:${latestActivityMsg.id}`,
        leadId: latestActivityMsg.leadId,
        title: `${latestActivityMsg.author?.name || latestActivityMsg.author?.email || "CRM Update"} · ${
          latestActivityMsg.lead.institutionName || latestActivityMsg.lead.name
        }`,
        preview:
          stripHtml(latestActivityMsg.body) ||
          latestActivityMsg.subject ||
          "Lead updated",
        createdAt: latestActivityMsg.createdAt.toISOString(),
      }
    : null;

  return {
    v: summaryRows[0]?.v ?? "0",
    unread: summaryRows[0]?.unread ?? 0,
    latestMsg,
    latestUpdate,
  };
}
