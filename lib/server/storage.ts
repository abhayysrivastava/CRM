import path from "node:path";
import fs from "node:fs";

/** Root folder for a storage area, outside /public (served only via auth'd routes). */
export function storageDir(sub: string): string {
  const dir = path.join(process.cwd(), "storage", sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Public uploads folder for locally stored avatars served directly by Next.js. */
export function publicAvatarDir(): string {
  const dir = path.join(process.cwd(), "public", "uploads", "avatars");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Absolute path for a stored key within an area. Guards against path traversal. */
export function filePath(sub: string, key: string): string {
  const dir = storageDir(sub);
  const full = path.join(dir, path.basename(key)); // basename strips any ../ segments
  if (path.dirname(full) !== dir) throw new Error("invalid key");
  return full;
}

export function publicAvatarFilePath(key: string): string {
  const dir = publicAvatarDir();
  const full = path.join(dir, path.basename(key));
  if (path.dirname(full) !== dir) throw new Error("invalid key");
  return full;
}

/** Root folder for chat attachments (direct messages + group chats). */
export function dmStorageDir(): string {
  return storageDir("dm");
}

/** Absolute path for a stored attachment key. Guards against path traversal. */
export function dmFilePath(key: string): string {
  return filePath("dm", key);
}

/** Absolute path for a stored profile-picture key. */
export function avatarFilePath(key: string): string {
  return filePath("avatars", key);
}

export const DM_MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
