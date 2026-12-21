import { prisma } from "@/lib/db";
import {
  appendLeadToPersonalBackup,
  postLeadToWebhook,
  type SheetBackupLeadInput,
} from "@/lib/google/sheets";

export type { SheetBackupLeadInput };

export type SheetSyncResult = {
  ok: boolean;
  skipped?: boolean;
  attempts?: number;
  status?: number;
  error?: string;
};

/**
 * Send a newly created lead row as flat JSON to GOOGLE_SHEET_WEBHOOK_URL.
 * Non-fatal: catches all network/HTTP errors, retries once on network failure or 5xx,
 * marks `sheetSynced = true` on success, and never throws to callers.
 */
export async function syncLeadToGoogleSheet(
  lead: SheetBackupLeadInput,
  options?: { timeoutMs?: number; retryDelayMs?: number }
): Promise<SheetSyncResult> {
  const rawUrl = process.env.GOOGLE_SHEET_WEBHOOK_URL?.trim();
  if (!rawUrl) {
    return { ok: false, skipped: true, error: "GOOGLE_SHEET_WEBHOOK_URL not configured" };
  }

  const secret = process.env.GOOGLE_SHEET_WEBHOOK_SECRET?.trim() || undefined;
  try {
    const res = await postLeadToWebhook(lead, rawUrl, secret, options);
    if (res.ok) {
      try {
        await prisma.lead.update({
          where: { id: lead.id },
          data: { sheetSynced: true },
        });
      } catch (dbErr) {
        console.error("[google-sheets-backup] Failed to persist sheetSynced flag:", dbErr);
      }
      return { ok: true, attempts: res.attempts, status: res.status };
    }
    console.error(`[google-sheets-backup] Lead ${lead.id} sync failed (${res.error})`);
    return { ok: false, attempts: res.attempts, status: res.status, error: res.error };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[google-sheets-backup] Lead ${lead.id} unexpected failure:`, msg);
    return { ok: false, error: msg };
  }
}

/**
 * Non-blocking backup to both global GOOGLE_SHEET_WEBHOOK_URL (if set)
 * and personal connected Google Sheets for the lead owner / creator.
 */
export function triggerLeadSheetBackup(lead: SheetBackupLeadInput, actorId?: string): void {
  void (async () => {
    const results = await Promise.allSettled([
      syncLeadToGoogleSheet(lead),
      (async () => {
        const userIds = Array.from(
          new Set([lead.salespersonId, actorId].filter((id): id is string => Boolean(id)))
        );
        let anyPersonalOk = false;
        for (const uid of userIds) {
          const ok = await appendLeadToPersonalBackup(uid, lead);
          if (ok) anyPersonalOk = true;
        }
        if (anyPersonalOk) {
          await prisma.lead
            .update({ where: { id: lead.id }, data: { sheetSynced: true } })
            .catch(() => {});
        }
      })(),
    ]);
    for (const r of results) {
      if (r.status === "rejected") {
        console.error(`[google-sheets-backup] Unhandled error for lead ${lead.id}:`, r.reason);
      }
    }
  })();
}
