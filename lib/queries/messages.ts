import { prisma } from "@/lib/db";

export type ChatUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  color: number;
  image: string | null;
};

export type Conversation = {
  user: ChatUser;
  lastId: string | null;
  lastBody: string | null;
  lastAt: string | null; // ISO
  lastFromMe: boolean;
  unread: number;
};

export type ChatAttachment = {
  name: string;
  type: string;
  size: number;
};

export type ChatMessage = {
  id: string;
  body: string;
  senderId: string;
  mine: boolean;
  createdAt: string; // ISO
  read: boolean;
  file: ChatAttachment | null;
};

/** Total unread direct messages for the navbar badge. */
export async function getUnreadCount(userId: string): Promise<number> {
  return prisma.directMessage.count({ where: { recipientId: userId, readAt: null } });
}

/**
 * One row per other user: everyone you can message, with the last line exchanged
 * and how many of their messages you haven't read. People you've never messaged
 * still appear (so you can start a chat), sorted after active threads.
 */
export async function getConversations(userId: string): Promise<Conversation[]> {
  const [users, dms] = await Promise.all([
    prisma.user.findMany({
      where: { id: { not: userId } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, email: true, role: true, color: true, image: true },
    }),
    prisma.directMessage.findMany({
      where: { OR: [{ senderId: userId }, { recipientId: userId }] },
      orderBy: { createdAt: "desc" },
      select: { id: true, senderId: true, recipientId: true, body: true, fileName: true, createdAt: true, readAt: true },
    }),
  ]);

  const last = new Map<string, { id: string; body: string; at: Date; fromMe: boolean }>();
  const unread = new Map<string, number>();
  for (const m of dms) {
    const other = m.senderId === userId ? m.recipientId : m.senderId;
    if (!last.has(other)) {
      const preview = m.body?.trim() ? m.body : m.fileName ? `📎 ${m.fileName}` : "";
      last.set(other, { id: m.id, body: preview, at: m.createdAt, fromMe: m.senderId === userId });
    }
    if (m.recipientId === userId && m.readAt === null) {
      unread.set(other, (unread.get(other) || 0) + 1);
    }
  }

  const rows: Conversation[] = users.map((u) => {
    const l = last.get(u.id);
    return {
      user: { id: u.id, name: u.name || u.email, email: u.email, role: u.role, color: u.color, image: u.image },
      lastId: l?.id ?? null,
      lastBody: l?.body ?? null,
      lastAt: l ? l.at.toISOString() : null,
      lastFromMe: l?.fromMe ?? false,
      unread: unread.get(u.id) || 0,
    };
  });

  rows.sort((a, b) => {
    if (a.lastAt && b.lastAt) return a.lastAt < b.lastAt ? 1 : -1;
    if (a.lastAt) return -1;
    if (b.lastAt) return 1;
    return a.user.name.localeCompare(b.user.name);
  });
  return rows;
}

/** The thread between the viewer and another user, oldest first. */
export async function getThread(userId: string, otherId: string, limit = 300): Promise<ChatMessage[]> {
  const msgs = await prisma.directMessage.findMany({
    where: {
      OR: [
        { senderId: userId, recipientId: otherId },
        { senderId: otherId, recipientId: userId },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: limit,
    select: {
      id: true,
      body: true,
      senderId: true,
      createdAt: true,
      readAt: true,
      fileKey: true,
      fileName: true,
      fileType: true,
      fileSize: true,
    },
  });
  return msgs.map((m) => ({
    id: m.id,
    body: m.body,
    senderId: m.senderId,
    mine: m.senderId === userId,
    createdAt: m.createdAt.toISOString(),
    read: m.readAt !== null,
    file: m.fileKey
      ? { name: m.fileName || "file", type: m.fileType || "application/octet-stream", size: m.fileSize || 0 }
      : null,
  }));
}

/** Mark every message the other user sent me as read. Returns how many changed. */
export async function markThreadRead(userId: string, otherId: string): Promise<number> {
  const res = await prisma.directMessage.updateMany({
    where: { recipientId: userId, senderId: otherId, readAt: null },
    data: { readAt: new Date() },
  });
  return res.count;
}
