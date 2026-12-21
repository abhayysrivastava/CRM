"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import {
  requireAdmin,
  requireUser,
  requireCan,
  canManageUsers,
  canManageSettings,
  canManageTemplates,
  ASSIGNABLE_ROLES,
  ROLE_COLOR,
} from "@/lib/rbac";
import { hashPassword } from "@/lib/password";
import { run, type ActionResult } from "@/lib/actionResult";
import type { Role } from "@prisma/client";

// ---------------- Stages (scoped to a pipeline) ----------------

/** The pipeline owner, or an admin/CEO, may edit that pipeline's stages. */
async function assertCanEditPipeline(pipelineId: string, userId: string, role: Role): Promise<string | null> {
  const pipeline = await prisma.pipeline.findUnique({ where: { id: pipelineId }, select: { ownerId: true } });
  if (!pipeline) return "Pipeline not found.";
  if (pipeline.ownerId !== userId && !canManageSettings(role)) return "You can't edit this pipeline.";
  return null;
}

export async function createStage(pipelineId: string, name: string): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    const err = await assertCanEditPipeline(pipelineId, me.id, me.role);
    if (err) return { ok: false, error: err };
    const max = await prisma.stage.aggregate({ where: { pipelineId }, _max: { sequence: true } });
    await prisma.stage.create({ data: { name, sequence: (max._max.sequence ?? 0) + 1, pipelineId } });
    revalidatePath("/settings/stages");
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function updateStage(
  id: string,
  data: { name?: string; isWon?: boolean; isFolded?: boolean; requirements?: string }
): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    const stage = await prisma.stage.findUnique({ where: { id }, select: { pipelineId: true } });
    if (!stage?.pipelineId) return { ok: false, error: "Stage not found." };
    const err = await assertCanEditPipeline(stage.pipelineId, me.id, me.role);
    if (err) return { ok: false, error: err };
    await prisma.stage.update({ where: { id }, data });
    revalidatePath("/settings/stages");
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function deleteStage(id: string): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    const stage = await prisma.stage.findUnique({ where: { id }, select: { pipelineId: true } });
    if (!stage?.pipelineId) return { ok: false, error: "Stage not found." };
    const err = await assertCanEditPipeline(stage.pipelineId, me.id, me.role);
    if (err) return { ok: false, error: err };
    const count = await prisma.lead.count({ where: { stageId: id } });
    if (count > 0) return { ok: false, error: `Cannot delete: ${count} lead(s) in this stage.` };
    await prisma.stage.delete({ where: { id } });
    revalidatePath("/settings/stages");
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function reorderStages(orderedIds: string[]): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    if (orderedIds.length === 0) return { ok: true };
    const first = await prisma.stage.findUnique({ where: { id: orderedIds[0] }, select: { pipelineId: true } });
    if (!first?.pipelineId) return { ok: false, error: "Stage not found." };
    const err = await assertCanEditPipeline(first.pipelineId, me.id, me.role);
    if (err) return { ok: false, error: err };
    await prisma.$transaction(
      orderedIds.map((id, i) => prisma.stage.update({ where: { id }, data: { sequence: i + 1 } }))
    );
    revalidatePath("/settings/stages");
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

// ---------------- Tags ----------------
export async function createTag(name: string, color: number): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    await requireUser();
    const tag = await prisma.tag.create({ data: { name, color } });
    revalidatePath("/settings/tags");
    return { ok: true, data: { id: tag.id } };
  });
}

export async function updateTag(id: string, data: { name?: string; color?: number }): Promise<ActionResult> {
  return run(async () => {
    await requireAdmin();
    await prisma.tag.update({ where: { id }, data });
    revalidatePath("/settings/tags");
    return { ok: true };
  });
}

export async function deleteTag(id: string): Promise<ActionResult> {
  return run(async () => {
    await requireAdmin();
    await prisma.tag.delete({ where: { id } });
    revalidatePath("/settings/tags");
    return { ok: true };
  });
}

// ---------------- Automation Rules ----------------
const ruleSchema = z.object({
  name: z.string().min(1),
  trigger: z.enum(["ON_CREATE", "ON_STAGE_CHANGE", "ON_FIELD_CHANGE", "ON_INACTIVITY_DAYS"]),
  condition: z.any().optional(),
  actions: z.array(z.any()),
  active: z.boolean().default(true),
});

export async function upsertAutomationRule(id: string | null, input: unknown): Promise<ActionResult> {
  return run(async () => {
    await requireAdmin();
    const data = ruleSchema.parse(input);
    if (id) {
      await prisma.automationRule.update({ where: { id }, data: data as never });
    } else {
      const max = await prisma.automationRule.aggregate({ _max: { sequence: true } });
      await prisma.automationRule.create({ data: { ...data, sequence: (max._max.sequence ?? 0) + 1 } as never });
    }
    revalidatePath("/settings/automation");
    return { ok: true };
  });
}

export async function toggleAutomationRule(id: string, active: boolean): Promise<ActionResult> {
  return run(async () => {
    await requireAdmin();
    await prisma.automationRule.update({ where: { id }, data: { active } });
    revalidatePath("/settings/automation");
    return { ok: true };
  });
}

export async function deleteAutomationRule(id: string): Promise<ActionResult> {
  return run(async () => {
    await requireAdmin();
    await prisma.automationRule.delete({ where: { id } });
    revalidatePath("/settings/automation");
    return { ok: true };
  });
}

// ---------------- Email Templates ----------------
const tplSchema = z.object({
  name: z.string().min(1),
  subject: z.string().min(1),
  bodyHtml: z.string().min(1),
});

export async function upsertTemplate(id: string | null, input: unknown): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageTemplates);
    const data = tplSchema.parse(input);
    if (id) await prisma.emailTemplate.update({ where: { id }, data });
    else await prisma.emailTemplate.create({ data });
    revalidatePath("/settings/templates");
    return { ok: true };
  });
}

export async function deleteTemplate(id: string): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageTemplates);
    await prisma.emailTemplate.delete({ where: { id } });
    revalidatePath("/settings/templates");
    return { ok: true };
  });
}

// ---------------- Users ----------------

const ASSIGNABLE = new Set<Role>(ASSIGNABLE_ROLES);

/** Guard against editing the two fixed top-level accounts (CEO / COO). */
function isFixedRole(role: Role) {
  return role === "CEO" || role === "COO";
}

export async function createUser(input: {
  name: string;
  email: string;
  role: Role;
  teamId: string | null;
  password: string;
}): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    if (!email || !email.includes("@")) return { ok: false, error: "A valid email is required." };
    if (!ASSIGNABLE.has(input.role)) return { ok: false, error: "Pick a valid role." };
    if ((input.password ?? "").length < 6) return { ok: false, error: "Password must be at least 6 characters." };
    const existing = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    if (existing) return { ok: false, error: "A user with that email already exists." };
    if (input.teamId) {
      const team = await prisma.team.findUnique({ where: { id: input.teamId }, select: { id: true } });
      if (!team) return { ok: false, error: "That team no longer exists." };
    }
    await prisma.user.create({
      data: {
        name: name || email,
        email,
        role: input.role,
        teamId: input.teamId || null,
        color: ROLE_COLOR[input.role],
        passwordHash: hashPassword(input.password),
      },
    });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

export async function updateUserRole(userId: string, role: Role): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    if (!ASSIGNABLE.has(role)) return { ok: false, error: "That role can't be assigned." };
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!target) return { ok: false, error: "User not found." };
    if (isFixedRole(target.role)) return { ok: false, error: "The CEO and COO accounts can't be re-roled." };
    await prisma.user.update({ where: { id: userId }, data: { role } });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

export async function updateUserTeam(userId: string, teamId: string | null): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (!target) return { ok: false, error: "User not found." };
    if (isFixedRole(target.role)) return { ok: false, error: "The CEO and COO accounts can't be reassigned." };
    if (teamId) {
      const team = await prisma.team.findUnique({ where: { id: teamId }, select: { id: true } });
      if (!team) return { ok: false, error: "That team no longer exists." };
    }
    await prisma.user.update({ where: { id: userId }, data: { teamId: teamId || null } });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

export async function updateUserColor(userId: string, color: number): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    if (me.id !== userId && !canManageUsers(me.role)) return { ok: false, error: "Forbidden" };
    await prisma.user.update({ where: { id: userId }, data: { color } });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

// ---------------- Teams ----------------
export async function createTeam(name: string, color = 3): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    const n = name.trim();
    if (!n) return { ok: false, error: "Team name is required." };
    const dup = await prisma.team.findUnique({ where: { name: n }, select: { id: true } });
    if (dup) return { ok: false, error: "A team with that name already exists." };
    await prisma.team.create({ data: { name: n, color } });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

export async function updateTeam(
  id: string,
  data: { name?: string; color?: number; targetRevenue?: number }
): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    const patch: { name?: string; color?: number; targetRevenue?: number } = {};
    if (data.name !== undefined) {
      const n = data.name.trim();
      if (!n) return { ok: false, error: "Team name is required." };
      patch.name = n;
    }
    if (data.color !== undefined) patch.color = data.color;
    if (data.targetRevenue !== undefined) {
      const t = Number(data.targetRevenue);
      if (!Number.isFinite(t) || t < 0) return { ok: false, error: "Target must be a positive number." };
      patch.targetRevenue = Math.round(t);
    }
    await prisma.team.update({ where: { id }, data: patch });
    revalidatePath("/settings/users");
    revalidatePath("/crm/team");
    return { ok: true };
  });
}

export async function deleteTeam(id: string): Promise<ActionResult> {
  return run(async () => {
    await requireCan(canManageUsers);
    // Members' teamId is set to null automatically (onDelete: SetNull).
    await prisma.team.delete({ where: { id } });
    revalidatePath("/settings/users");
    return { ok: true };
  });
}

// ---------------- Saved Filters ----------------
export async function saveFilter(name: string, domain: unknown): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await prisma.savedFilter.create({ data: { userId: user.id, name, domain: domain as never } });
    revalidatePath("/crm/pipeline");
    return { ok: true };
  });
}

export async function deleteSavedFilter(id: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await prisma.savedFilter.deleteMany({ where: { id, userId: user.id } });
    return { ok: true };
  });
}
