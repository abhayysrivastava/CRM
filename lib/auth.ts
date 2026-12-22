import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { hasGmail, hasCalendar } from "@/lib/google/scopes";
import { authConfig } from "@/lib/auth.config";
import { verifyPassword } from "@/lib/password";
import type { Role } from "@prisma/client";

/**
 * Username/password provider. Sign in with email, full name or first name
 * (e.g. "vaishnavi") plus the account password.
 */
const passwordProvider = Credentials({
  id: "password",
  name: "Core5",
  credentials: {
    username: { label: "Username", type: "text" },
    password: { label: "Password", type: "password" },
  },
  async authorize(creds) {
    const id = String(creds?.username ?? "").trim().toLowerCase();
    const pw = String(creds?.password ?? "");
    if (!id || !pw) return null;
    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: { equals: id, mode: "insensitive" } },
          { name: { contains: id, mode: "insensitive" } },
        ],
      },
    });
    if (!user || !verifyPassword(pw, user.passwordHash)) return null;
    return { id: user.id, name: user.name, email: user.email, image: user.image };
  },
});

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: Role;
      color: number;
      teamId: string | null;
    } & DefaultSession["user"];
  }
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [passwordProvider],
  adapter: PrismaAdapter(prisma),
  session: { strategy: "jwt" },
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user, trigger, session }) {
      // On sign-in `user` is the adapter user; re-read from DB so the role set
      // by events.signIn (ADMIN for new users) is reflected immediately.
      if (user?.id) {
        token.uid = user.id;
        const db = await prisma.user.findUnique({ where: { id: user.id } });
        token.role = db?.role ?? "TEAM";
        token.color = db?.color ?? 5;
        token.teamId = db?.teamId ?? null;
        token.name = db?.name ?? user.name ?? null;
        token.picture = db?.image ?? null;
      }
      // Refresh role/color/team (and name/picture) from DB when the session is
      // updated — e.g. after the user changes their profile picture.
      if (trigger === "update" && token.uid) {
        const db = await prisma.user.findUnique({ where: { id: token.uid as string } });
        if (db) {
          token.role = db.role;
          token.color = db.color;
          token.teamId = db.teamId ?? null;
          token.name = db.name ?? token.name;
          token.picture = db.image ?? null;
        }
        if (session && typeof session === "object" && "image" in session) {
          token.picture = (session as { image?: string | null }).image ?? null;
        }
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user && token.uid) {
        session.user.id = token.uid as string;
        session.user.role = (token.role as Role) ?? "TEAM";
        session.user.color = (token.color as number) ?? 5;
        session.user.teamId = (token.teamId as string | null) ?? null;
        session.user.image = (token.picture as string | null | undefined) ?? null;
      }
      return session;
    },
  },
  events: {
    async signIn({ user, account, isNewUser }) {
      if (!account || account.provider !== "google" || !user.email) return;
      const data: Record<string, unknown> = {
        gmailConnected: hasGmail(account.scope),
        calendarConnected: hasCalendar(account.scope),
        needsReconnect: false,
      };
      if (account.refresh_token) {
        data.googleRefreshTokenEnc = encrypt(account.refresh_token as string);
      }
      if (isNewUser) data.role = "ADMIN";
      await prisma.user.update({ where: { email: user.email }, data }).catch(() => {});
    },
  },
});
