"use server";

import { z } from "zod";
import { stat, unlink } from "node:fs/promises";
import { requireUser } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { hashPassword, verifyPassword } from "@/lib/password";
import { run, type ActionResult } from "@/lib/actionResult";
import { blobConfigured, headSize, deleteObject } from "@/lib/server/blob";
import { avatarFilePath, publicAvatarFilePath, AVATAR_MAX_BYTES } from "@/lib/server/storage";

const avatarSchema = z.object({
  key: z.string().min(1).max(200),
  fileType: z.string().max(150).default("image/*"),
});

function avatarUrl(key: string): string {
  return `/api/avatar/${encodeURIComponent(key)}`;
}

/** Best-effort removal of a previously stored avatar object/file. Never throws. */
async function deleteAvatarByUrl(url: string | null | undefined) {
  if (!url) return;
  try {
    const m = /\/(?:api\/avatar|uploads\/avatars)\/([^/?#]+)/.exec(url);
    if (!m) return;
    const key = decodeURIComponent(m[1]);
    if (blobConfigured()) await deleteObject(key);
    await unlink(publicAvatarFilePath(key)).catch(() => {});
    await unlink(avatarFilePath(key)).catch(() => {});
  } catch (err) {
    console.warn("[avatar] Old avatar cleanup failed:", err instanceof Error ? err.message : err);
  }
}

export async function setProfilePicture(input: {
  key: string;
  fileType: string;
}): Promise<ActionResult<{ image: string }>> {
  return run(async () => {
    const me = await requireUser();
    const data = avatarSchema.parse(input);

    let size: number | null;
    if (blobConfigured()) {
      size = await headSize(data.key);
    } else {
      try {
        size = (await stat(avatarFilePath(data.key))).size;
      } catch {
        size = null;
      }
    }
    if (size == null) return { ok: false, error: "Upload did not complete. Please try again." };
    if (size > AVATAR_MAX_BYTES) {
      if (blobConfigured()) await deleteObject(data.key);
      else await unlink(avatarFilePath(data.key)).catch(() => {});
      return { ok: false, error: "Image must be 5 MB or smaller." };
    }

    const prev = await prisma.user.findUnique({ where: { id: me.id }, select: { image: true } });
    const image = avatarUrl(data.key);
    await prisma.user.update({
      where: { id: me.id },
      data: { image, avatarData: null, avatarMime: null },
    });
    await deleteAvatarByUrl(prev?.image);

    return { ok: true, data: { image } };
  });
}

/** Remove the current user's profile picture (falls back to the colored initials). */
export async function removeProfilePicture(): Promise<ActionResult> {
  return run(async () => {
    const me = await requireUser();
    const prev = await prisma.user.findUnique({ where: { id: me.id }, select: { image: true } });
    await prisma.user.update({
      where: { id: me.id },
      data: { image: null, avatarData: null, avatarMime: null },
    });
    await deleteAvatarByUrl(prev?.image);
    return { ok: true };
  });
}

export async function changePassword(current: string, next: string): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    if (!next || next.length < 6) return { ok: false, error: "New password must be at least 6 characters." };
    const db = await prisma.user.findUnique({ where: { id: user.id }, select: { passwordHash: true } });
    if (!verifyPassword(current, db?.passwordHash)) {
      return { ok: false, error: "Current password is incorrect." };
    }
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: hashPassword(next) } });
    return { ok: true };
  });
}
