import { cache } from "react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import type { Prisma, Role } from "@prisma/client";
import { seesAll, seesOwnTeam, canManageSettings } from "@/lib/roles";

// Re-export the pure, client-safe role helpers so existing server-side imports
// from "@/lib/rbac" keep working.
export {
  ROLE_LABEL,
  ROLE_DESC,
  ROLE_COLOR,
  ASSIGNABLE_ROLES,
  seesAll,
  seesOwnTeam,
  canManageSettings,
  canManageTemplates,
  canManageUsers,
  canTransferLead,
  canAssignLead,
  canManageChecklist,
  canManageChecklistItem,
  canApproveChecklist,
  canDeleteLead,
  canViewTeam,
  isExecutive,
  hasExecPortal,
  isAdmin,
  canBroadcast,
  canCreateGroup,
  can,
} from "@/lib/roles";

export class AuthError extends Error {
  constructor(message = "Not authenticated") {
    super(message);
    this.name = "AuthError";
  }
}
export class ForbiddenError extends Error {
  constructor(message = "Forbidden") {
    super(message);
    this.name = "ForbiddenError";
  }
}

export type SessionUser = {
  id: string;
  email: string;
  name?: string | null;
  image?: string | null;
  role: Role;
  color: number;
  teamId: string | null;
};

/** Returns the logged-in user or null (deduplicated per request via React cache). */
export const getCurrentUser = cache(async (): Promise<SessionUser | null> => {
  const session = await auth();
  if (!session?.user?.id) return null;
  return {
    id: session.user.id,
    email: session.user.email as string,
    name: session.user.name,
    image: session.user.image,
    role: session.user.role,
    color: session.user.color,
    teamId: session.user.teamId ?? null,
  };
});

/** Throws AuthError if not logged in. Use at the top of every server action. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) throw new AuthError();
  return user;
}

/** Throws unless the current user is CEO or ADMIN (settings / destructive). */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!canManageSettings(user.role)) throw new ForbiddenError("Admins only");
  return user;
}

/** Throws unless the current user's role passes `check`. */
export async function requireCan(
  check: (role: Role) => boolean,
  message = "Forbidden"
): Promise<SessionUser> {
  const user = await requireUser();
  if (!check(user.role)) throw new ForbiddenError(message);
  return user;
}

// ----------------------------- Visibility scope -----------------------------

export type ResolvedScope = { all: true } | { all: false; userIds: string[] };

const resolveScopeById = cache(
  async (userId: string, fallbackRole: Role, fallbackTeamId: string | null): Promise<ResolvedScope> => {
    // Read live role & teamId from DB so admin changes apply immediately without re-login.
    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: true, teamId: true },
    });
    const role = current?.role ?? fallbackRole;
    const teamId = current ? current.teamId : fallbackTeamId;

    if (seesAll(role)) return { all: true };

    if (role === "MANAGER") {
      const or: Prisma.UserWhereInput[] = [{ role: { in: ["TEAM_LEAD", "TEAM"] } }];
      if (teamId) or.push({ teamId });
      const members = await prisma.user.findMany({
        where: { OR: or },
        select: { id: true },
      });
      const ids = members.map((m) => m.id);
      if (!ids.includes(userId)) ids.push(userId);
      return { all: false, userIds: ids };
    }

    if (seesOwnTeam(role) && teamId) {
      const members = await prisma.user.findMany({
        where: { teamId },
        select: { id: true },
      });
      const ids = members.map((m) => m.id);
      if (!ids.includes(userId)) ids.push(userId);
      return { all: false, userIds: ids };
    }

    return { all: false, userIds: [userId] };
  }
);

/**
 * Resolves which salespeople's leads the given user may see (cached per request).
 * - CEO / COO / ADMIN => everything (all offices & teams)
 * - MANAGER => members of their own team plus all lower-tier roles (TEAM_LEAD, TEAM)
 * - TEAM_LEAD => members of their own team
 * - TEAM (or TEAM_LEAD with no team) => only themselves
 */
export async function resolveScope(user: SessionUser): Promise<ResolvedScope> {
  return resolveScopeById(user.id, user.role, user.teamId);
}

/** Lead `where` fragment for a resolved scope (undefined = no restriction). */
export function scopeLeadWhere(scope: ResolvedScope): Prisma.LeadWhereInput | undefined {
  return scope.all ? undefined : { salespersonId: { in: scope.userIds } };
}

/** Convenience: resolve + build the lead where fragment in one call. */
export async function leadScopeWhere(user: SessionUser): Promise<Prisma.LeadWhereInput | undefined> {
  return scopeLeadWhere(await resolveScope(user));
}
