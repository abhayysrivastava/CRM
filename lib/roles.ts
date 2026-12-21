// Pure, client-safe role metadata & capability predicates.
// No server-only imports (prisma/auth) live here, so this module can be used
// from both client and server components. Server-only helpers live in lib/rbac.ts.
import type { Role } from "@prisma/client";

/** Human label shown on badges / dropdowns. */
export const ROLE_LABEL: Record<Role, string> = {
  CEO: "CEO",
  COO: "COO",
  ADMIN: "Admin",
  MANAGER: "Manager",
  TEAM_LEAD: "Team Lead",
  TEAM: "Team",
};

/** One-line description of what each role can see. */
export const ROLE_DESC: Record<Role, string> = {
  CEO: "Sees all data — every office, combined analytics",
  COO: "Sees all lower teams & offices, plus user management",
  ADMIN: "Sees all teams & leads, plus settings & configuration",
  MANAGER: "Own team and all Team Lead / Team members",
  TEAM_LEAD: "Their whole team (own office)",
  TEAM: "Own leads only",
};

/** Palette index (ODOO_COLORS) for the colored role badge. */
export const ROLE_COLOR: Record<Role, number> = {
  CEO: 9, // magenta
  COO: 7, // teal
  ADMIN: 1, // red
  MANAGER: 11, // violet
  TEAM_LEAD: 3, // amber
  TEAM: 4, // blue
};

/** Roles a CEO/COO may assign to users they create (CEO & COO are fixed). */
export const ASSIGNABLE_ROLES: Role[] = ["ADMIN", "MANAGER", "TEAM_LEAD", "TEAM"];

// ----------------------------- Visibility -----------------------------

/**
 * Visibility spans every office/team (read all lower teams' data).
 * CEO, COO, and ADMIN oversee all teams across the company.
 */
export function seesAll(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "ADMIN";
}
/**
 * Visibility scoped to the user's own team (plus lower-tier roles for MANAGER).
 */
export function seesOwnTeam(role: Role): boolean {
  return role === "MANAGER" || role === "TEAM_LEAD";
}

// ----------------------------- Capabilities -----------------------------

export function canManageSettings(role: Role): boolean {
  return role === "CEO" || role === "ADMIN";
}
export function canManageUsers(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "ADMIN";
}
export function canTransferLead(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "ADMIN" || role === "MANAGER";
}

/** Manager and above may assign/reassign leads; Salesperson (TEAM / TEAM_LEAD) cannot. */
export function canAssignLead(role: Role): boolean {
  return canTransferLead(role);
}

/** Manager and above may view, create, and edit email templates. */
export function canManageTemplates(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "ADMIN" || role === "MANAGER";
}

/** Every user may edit/manage only their own personal checklist items (ownerId === userId). */
export function canManageChecklistItem(
  userId: string,
  itemOwnerId?: string | null,
  leadSalespersonId?: string | null
): boolean {
  const effectiveOwner = itemOwnerId ?? leadSalespersonId ?? null;
  return Boolean(effectiveOwner && effectiveOwner === userId);
}

/** ONLY the assigned salesperson on a lead may approve/finalize its checklist. */
export function canApproveChecklist(userId: string, leadSalespersonId?: string | null): boolean {
  return Boolean(leadSalespersonId && leadSalespersonId === userId);
}

/** @deprecated Use canManageChecklistItem / canApproveChecklist instead. */
export function canManageChecklist(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "ADMIN" || role === "MANAGER";
}
export function canDeleteLead(role: Role): boolean {
  return role === "CEO" || role === "ADMIN";
}
/** Can open the Team / analytics area (anyone who sees beyond their own leads). */
export function canViewTeam(role: Role): boolean {
  return role !== "TEAM";
}
/** CEO gets the combined cross-team executive portal. */
export function isExecutive(role: Role): boolean {
  return role === "CEO";
}
/**
 * CEO & COO get the redesigned executive portal (activity dashboard with
 * daily/weekly/monthly/quarterly/yearly periods) in place of a sales pipeline.
 * CEO sees every team; COO sees only their own team (scope applied separately).
 */
export function hasExecPortal(role: Role): boolean {
  return role === "CEO" || role === "COO";
}
export function isAdmin(role: Role): boolean {
  return canManageSettings(role);
}
/**
 * May send a combined (broadcast) message to a whole team at once.
 * CEO → any team; COO & Team Lead → their own team only (enforced server-side).
 */
export function canBroadcast(role: Role): boolean {
  return role === "CEO" || role === "COO" || role === "TEAM_LEAD";
}
/**
 * May create a group chat and manage its membership. Managers & team leads
 * (and executives/admins above them) can; plain TEAM members cannot.
 */
export function canCreateGroup(role: Role): boolean {
  return role !== "TEAM";
}

/** Legacy helper kept for callers that pass an action string. */
export function can(
  role: Role,
  action: "manage_settings" | "manage_users" | "delete_lead" | "edit_lead" | "view_lead" | "transfer_lead"
): boolean {
  switch (action) {
    case "manage_settings":
      return canManageSettings(role);
    case "manage_users":
      return canManageUsers(role);
    case "delete_lead":
      return canDeleteLead(role);
    case "transfer_lead":
      return canTransferLead(role);
    case "edit_lead":
    case "view_lead":
      return true;
    default:
      return false;
  }
}
