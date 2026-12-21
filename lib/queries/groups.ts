import { prisma } from "@/lib/db";
import type { ChatAttachment } from "@/lib/queries/messages";

export type GroupSummary = {
  id: string;
  name: string;
  memberCount: number;
  lastId: string | null;
  lastBody: string | null;
  lastAt: string | null; // ISO
  lastSender: string | null;
  unread: number;
  isOwner: boolean;
};

export type GroupChatMessage = {
  id: string;
  body: string;
  senderId: string;
  mine: boolean;
  senderName: string;
  senderColor: number;
  senderImage: string | null;
  createdAt: string; // ISO
  file: ChatAttachment | null;
};

export type GroupMemberRow = {
  id: string;
  name: string;
  email: string;
  color: number;
  image: string | null;
  isOwner: boolean;
};

export type GroupDetail = {
  id: string;
  name: string;
  isOwner: boolean;
  ownerId: string;
  members: GroupMemberRow[];
};

/** Groups the user belongs to, with last-line preview and unread count. */
export async function getGroupsForUser(userId: string): Promise<GroupSummary[]> {
  const memberships = await prisma.chatGroupMember.findMany({
    where: { userId },
    select: {
      lastReadAt: true,
      group: {
        select: { id: true, name: true, createdById: true, _count: { select: { members: true } } },
      },
    },
  });

  const summaries = await Promise.all(
    memberships.map(async (m) => {
      const g = m.group;
      const [last, unread] = await Promise.all([
        prisma.groupMessage.findFirst({
          where: { groupId: g.id },
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            body: true,
            fileName: true,
            createdAt: true,
            senderId: true,
            sender: { select: { name: true, email: true } },
          },
        }),
        prisma.groupMessage.count({
          where: {
            groupId: g.id,
            senderId: { not: userId },
            ...(m.lastReadAt ? { createdAt: { gt: m.lastReadAt } } : {}),
          },
        }),
      ]);

      const preview = last
        ? last.body?.trim()
          ? last.body
          : last.fileName
            ? `📎 ${last.fileName}`
            : ""
        : null;

      return {
        id: g.id,
        name: g.name,
        memberCount: g._count.members,
        lastId: last?.id ?? null,
        lastBody: preview,
        lastAt: last ? last.createdAt.toISOString() : null,
        lastSender: last
          ? last.senderId === userId
            ? "You"
            : last.sender?.name || last.sender?.email || null
          : null,
        unread,
        isOwner: g.createdById === userId,
      } satisfies GroupSummary;
    })
  );

  summaries.sort((a, b) => {
    if (a.lastAt && b.lastAt) return a.lastAt < b.lastAt ? 1 : -1;
    if (a.lastAt) return -1;
    if (b.lastAt) return 1;
    return a.name.localeCompare(b.name);
  });
  return summaries;
}

/** Total unread group messages across all the user's groups (single-query aggregate). */
export async function getGroupUnreadTotal(userId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ c: number }[]>`
    SELECT COUNT(*)::int AS c
    FROM "GroupMessage" gm
    JOIN "ChatGroupMember" cgm ON cgm."groupId" = gm."groupId"
    WHERE cgm."userId" = ${userId}
      AND gm."senderId" <> ${userId}
      AND (cgm."lastReadAt" IS NULL OR gm."createdAt" > cgm."lastReadAt")
  `;
  return rows[0]?.c ?? 0;
}

/** The shared thread of a group, oldest first — or null if the user isn't a member. */
export async function getGroupThread(
  userId: string,
  groupId: string,
  limit = 300
): Promise<GroupChatMessage[] | null> {
  const member = await prisma.chatGroupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    select: { groupId: true },
  });
  if (!member) return null;

  const msgs = await prisma.groupMessage.findMany({
    where: { groupId },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: {
      id: true,
      body: true,
      senderId: true,
      createdAt: true,
      fileKey: true,
      fileName: true,
      fileType: true,
      fileSize: true,
      sender: { select: { name: true, email: true, color: true, image: true } },
    },
  });

  return msgs.map((m) => ({
    id: m.id,
    body: m.body,
    senderId: m.senderId,
    mine: m.senderId === userId,
    senderName: m.sender?.name || m.sender?.email || "Someone",
    senderColor: m.sender?.color ?? 5,
    senderImage: m.sender?.image ?? null,
    createdAt: m.createdAt.toISOString(),
    file: m.fileKey
      ? { name: m.fileName || "file", type: m.fileType || "application/octet-stream", size: m.fileSize || 0 }
      : null,
  }));
}

/** Members + ownership for the group-management panel (members only). */
export async function getGroupDetail(userId: string, groupId: string): Promise<GroupDetail | null> {
  const group = await prisma.chatGroup.findUnique({
    where: { id: groupId },
    select: {
      id: true,
      name: true,
      createdById: true,
      members: {
        select: { user: { select: { id: true, name: true, email: true, color: true, image: true } } },
        orderBy: { joinedAt: "asc" },
      },
    },
  });
  if (!group) return null;
  if (!group.members.some((m) => m.user.id === userId)) return null;

  return {
    id: group.id,
    name: group.name,
    ownerId: group.createdById,
    isOwner: group.createdById === userId,
    members: group.members.map((m) => ({
      id: m.user.id,
      name: m.user.name || m.user.email,
      email: m.user.email,
      color: m.user.color,
      image: m.user.image,
      isOwner: m.user.id === group.createdById,
    })),
  };
}
