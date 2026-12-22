import { NextResponse } from "next/server";
import { writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { blobConfigured, deleteObject, publicObjectUrl, putObject } from "@/lib/server/blob";
import { AVATAR_MAX_BYTES, avatarFilePath, publicAvatarFilePath } from "@/lib/server/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

const EXT_TO_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function isReadOnlyServerless(): boolean {
  return Boolean(
    process.env.NETLIFY ||
      process.env.AWS_LAMBDA_FUNCTION_NAME ||
      process.env.VERCEL
  );
}

async function cleanupOldAvatar(prevUrl: string | null | undefined, keepKey?: string) {
  if (!prevUrl) return;
  try {
    const m = /\/(?:api\/avatar|uploads\/avatars)\/([^/?#]+)/.exec(prevUrl);
    if (!m) return;
    const oldKey = decodeURIComponent(m[1]);
    if (keepKey && oldKey === keepKey) return;

    if (blobConfigured()) {
      await deleteObject(oldKey);
    }
    await unlink(publicAvatarFilePath(oldKey)).catch(() => {});
    await unlink(avatarFilePath(oldKey)).catch(() => {});
  } catch (err) {
    console.warn("[avatar-upload] Old avatar cleanup skipped:", err instanceof Error ? err.message : err);
  }
}

/**
 * Single-step multipart FormData avatar upload:
 *   POST /api/avatar/upload  (FormData with "file" or "avatar")
 *   -> { ok: true, image, storage }
 * Handles R2 (server-side PUT, zero browser CORS), local public/uploads/avatars
 * (with recursive mkdir), and Postgres BYTEA fallback on read-only serverless.
 */
export async function POST(req: Request) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Not authenticated. Please sign in again." }, { status: 401 });
    }

    let form: FormData;
    try {
      form = await req.formData();
    } catch (err) {
      console.error("[avatar-upload] Invalid FormData:", err);
      return NextResponse.json(
        { error: "Invalid multipart form upload. Send FormData without setting a manual Content-Type header." },
        { status: 400 }
      );
    }

    const entry = form.get("file") ?? form.get("avatar");
    if (!entry || typeof entry === "string") {
      return NextResponse.json(
        { error: "No image file received (expected FormData field 'file' or 'avatar')." },
        { status: 400 }
      );
    }

    const rawExt = path.extname(entry.name || "").toLowerCase();
    const rawType = (entry.type || "").toLowerCase().trim();
    const mime = ALLOWED_MIME_EXT[rawType] ? (rawType === "image/jpg" ? "image/jpeg" : rawType) : EXT_TO_MIME[rawExt];

    if (!mime || !ALLOWED_MIME_EXT[mime]) {
      return NextResponse.json(
        { error: "Unsupported image format. Please upload a JPEG, PNG, or WebP image." },
        { status: 400 }
      );
    }

    if (entry.size <= 0) {
      return NextResponse.json({ error: "Uploaded file is empty." }, { status: 400 });
    }
    if (entry.size > AVATAR_MAX_BYTES) {
      return NextResponse.json(
        { error: "Image is too large. Maximum allowed size is 5 MB." },
        { status: 413 }
      );
    }

    const buffer = Buffer.from(await entry.arrayBuffer());
    if (buffer.byteLength > AVATAR_MAX_BYTES) {
      return NextResponse.json(
        { error: "Image is too large. Maximum allowed size is 5 MB." },
        { status: 413 }
      );
    }

    const ext = ALLOWED_MIME_EXT[mime];
    const timestamp = Date.now();
    const key = `${session.user.id}-${timestamp}${ext}`;

    const prev = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { image: true },
    });

    let imageUrl = "";
    let storageMode: "r2" | "local" | "db" = "db";
    let r2Error: string | null = null;

    // 1. Try Cloudflare R2 server-side if configured (avoids browser CORS failures)
    if (blobConfigured()) {
      try {
        await putObject(key, buffer, mime);
        imageUrl = publicObjectUrl(key) || `/api/avatar/${encodeURIComponent(key)}?v=${timestamp}`;
        storageMode = "r2";
        await prisma.user.update({
          where: { id: session.user.id },
          data: { image: imageUrl, avatarData: null, avatarMime: null },
        });
      } catch (err) {
        r2Error = err instanceof Error ? err.message : String(err);
        console.error("[avatar-upload] R2 upload failed, falling back:", r2Error);
      }
    }

    // 2. Local disk fallback when persistent disk is writable (local dev / non-serverless)
    if (!imageUrl && !isReadOnlyServerless()) {
      try {
        const dest = publicAvatarFilePath(key);
        await writeFile(dest, buffer);
        imageUrl = `/uploads/avatars/${encodeURIComponent(key)}?v=${timestamp}`;
        storageMode = "local";
        await prisma.user.update({
          where: { id: session.user.id },
          data: { image: imageUrl, avatarData: null, avatarMime: null },
        });
      } catch (fsErr) {
        console.warn(
          "[avatar-upload] Local disk write failed, falling back to database storage:",
          fsErr instanceof Error ? fsErr.message : fsErr
        );
      }
    }

    // 3. Guaranteed serverless fallback (Netlify / read-only filesystem without R2)
    if (!imageUrl) {
      imageUrl = `/api/avatar/${encodeURIComponent(key)}?v=${timestamp}`;
      storageMode = "db";
      await prisma.user.update({
        where: { id: session.user.id },
        data: { image: imageUrl, avatarData: buffer, avatarMime: mime },
      });
    }

    await cleanupOldAvatar(prev?.image, key);

    return NextResponse.json({
      ok: true,
      image: imageUrl,
      key,
      storage: storageMode,
      ...(r2Error ? { warning: `Saved via ${storageMode} fallback (R2 error: ${r2Error})` } : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unexpected error while uploading avatar.";
    console.error("[avatar-upload] Fatal error:", err);
    return NextResponse.json({ error: `Avatar upload failed: ${message}` }, { status: 500 });
  }
}
