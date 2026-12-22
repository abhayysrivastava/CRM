import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { avatarFilePath, publicAvatarFilePath } from "@/lib/server/storage";
import { blobConfigured, headSize, presignGet } from "@/lib/server/blob";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPE_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
};

function mimeFromKey(key: string): string {
  const ext = (key.match(/\.[a-zA-Z0-9]+$/)?.[0] || "").toLowerCase();
  return TYPE_BY_EXT[ext] || "application/octet-stream";
}

async function tryLocalPath(fullPath: string, key: string): Promise<Response | null> {
  try {
    const info = await stat(fullPath);
    const stream = Readable.toWeb(createReadStream(fullPath)) as ReadableStream;
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": mimeFromKey(key),
        "Content-Length": String(info.size),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return null;
  }
}

/**
 * Serve a profile picture to any signed-in CRM user.
 * Checks R2 -> local public/uploads/avatars -> local storage/avatars -> Postgres avatarData.
 */
export async function GET(_req: Request, { params }: { params: { key: string } }) {
  const session = await auth();
  if (!session?.user?.id) return new Response("unauthenticated", { status: 401 });

  const key = decodeURIComponent(params.key);

  if (blobConfigured()) {
    try {
      const size = await headSize(key);
      if (size !== null) {
        const url = await presignGet(key);
        return Response.redirect(url, 302);
      }
    } catch {
      // Fall through to local/DB checks if R2 object lookup fails
    }
  }

  try {
    const pub = await tryLocalPath(publicAvatarFilePath(key), key);
    if (pub) return pub;
  } catch {
    /* ignore */
  }

  try {
    const legacy = await tryLocalPath(avatarFilePath(key), key);
    if (legacy) return legacy;
  } catch {
    /* ignore */
  }

  // Postgres binary fallback (for serverless deployments without R2)
  const db = await prisma.user.findFirst({
    where: {
      avatarData: { not: null },
      OR: [{ image: { contains: key } }, { image: { contains: encodeURIComponent(key) } }],
    },
    select: { avatarData: true, avatarMime: true },
  });

  if (db?.avatarData) {
    const body = new Uint8Array(db.avatarData);
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": db.avatarMime || mimeFromKey(key),
        "Content-Length": String(body.byteLength),
        "Cache-Control": "private, max-age=86400",
      },
    });
  }

  return new Response("not found", { status: 404 });
}
