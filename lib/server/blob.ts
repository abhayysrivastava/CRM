// Attachment and avatar storage abstraction.
//
// Production (Cloudflare R2 when configured): server-side upload via aws4fetch
// (no browser CORS needed) + presigned GET or public R2 URL.
// Fallback: local disk (public/uploads/avatars + storage/dm) or Neon Postgres for
// avatars on read-only serverless runtimes when R2 isn't configured.
import { AwsClient } from "aws4fetch";

export const DM_MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB

function getR2Config() {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const endpoint =
    process.env.R2_ENDPOINT?.trim() ||
    (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");
  const bucket = process.env.R2_BUCKET?.trim() || process.env.R2_BUCKET_NAME?.trim() || "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() || "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() || "";
  const publicUrl = process.env.R2_PUBLIC_URL?.trim().replace(/\/$/, "") || "";
  return { endpoint, bucket, accessKeyId, secretAccessKey, publicUrl };
}

/** True when R2 credentials and bucket are configured. Otherwise uses local/DB fallback. */
export function blobConfigured(): boolean {
  const cfg = getR2Config();
  return Boolean(cfg.endpoint && cfg.bucket && cfg.accessKeyId && cfg.secretAccessKey);
}

function client(): AwsClient {
  const cfg = getR2Config();
  return new AwsClient({
    accessKeyId: cfg.accessKeyId,
    secretAccessKey: cfg.secretAccessKey,
    service: "s3",
    region: "auto",
  });
}

function objectUrl(key: string): string {
  const cfg = getR2Config();
  return `${cfg.endpoint.replace(/\/$/, "")}/${cfg.bucket}/${encodeURIComponent(key)}`;
}

export function publicObjectUrl(key: string): string | null {
  const cfg = getR2Config();
  if (!cfg.publicUrl) return null;
  return `${cfg.publicUrl}/${encodeURIComponent(key)}`;
}

/** Upload a buffer straight from the Node server to R2 (avoids browser CORS issues). */
export async function putObject(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string
): Promise<void> {
  const payload = body instanceof Uint8Array ? body : new Uint8Array(body);
  const signed = await client().sign(
    new Request(objectUrl(key), {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: payload as unknown as BodyInit,
    })
  );
  const res = await fetch(signed);
  if (!res.ok) {
    const msg = await res.text().catch(() => "");
    throw new Error(`R2 upload failed (HTTP ${res.status})${msg ? `: ${msg.slice(0, 200)}` : ""}`);
  }
}

/**
 * A presigned PUT URL the browser uploads large files directly to (R2 mode only).
 */
export async function presignPut(key: string, _contentType: string, expiresSec = 900): Promise<string> {
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(expiresSec));
  const signed = await client().sign(new Request(url, { method: "PUT" }), { aws: { signQuery: true } });
  return signed.url;
}

/** A presigned GET URL for downloading/previewing (R2 mode only). */
export async function presignGet(key: string, downloadName?: string, expiresSec = 900): Promise<string> {
  const url = new URL(objectUrl(key));
  url.searchParams.set("X-Amz-Expires", String(expiresSec));
  if (downloadName) {
    url.searchParams.set(
      "response-content-disposition",
      `attachment; filename="${downloadName.replace(/["\\\r\n]/g, "_")}"`
    );
  }
  const signed = await client().sign(new URL(url).toString(), {
    method: "GET",
    aws: { signQuery: true },
  });
  return signed.url;
}

/** Verify an uploaded object exists and return its real byte size (R2 mode). */
export async function headSize(key: string): Promise<number | null> {
  const signed = await client().sign(new Request(objectUrl(key), { method: "HEAD" }));
  const res = await fetch(signed);
  if (!res.ok) return null;
  const len = Number(res.headers.get("content-length") || 0);
  return Number.isFinite(len) ? len : null;
}

/** Delete an object (used when replacing/deleting files). Best-effort; never throws. */
export async function deleteObject(key: string): Promise<void> {
  try {
    const signed = await client().sign(new Request(objectUrl(key), { method: "DELETE" }));
    await fetch(signed);
  } catch (err) {
    console.warn("[blob] Failed to delete R2 object", key, err instanceof Error ? err.message : err);
  }
}
