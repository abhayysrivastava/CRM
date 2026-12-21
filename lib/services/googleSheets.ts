import { prisma } from "@/lib/db";

export type SheetBackupLeadInput = {
  id: string;
  createdAt?: Date | string;
  name?: string | null;
  institutionName?: string | null;
  contactName?: string | null;
  phone?: string | null;
  mobile?: string | null;
  email?: string | null;
  source?: string | null;
  stageId?: string | null;
  salespersonId?: string | null;
  description?: string | null;
  stage?: { name: string } | null;
  salesperson?: { name: string | null; email: string } | null;
};

export type SheetSyncResult = {
  ok: boolean;
  skipped?: boolean;
  attempts?: number;
  status?: number;
  error?: string;
};

function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

async function resolveRelations(lead: SheetBackupLeadInput) {
  let stageName = lead.stage?.name ?? "";
  let assignedSalesperson = lead.salesperson
    ? lead.salesperson.name || lead.salesperson.email
    : "";

  if (!stageName && lead.stageId) {
    const st = await prisma.stage.findUnique({
      where: { id: lead.stageId },
      select: { name: true },
    });
    stageName = st?.name ?? "";
  }

  if (!assignedSalesperson && lead.salespersonId) {
    const sp = await prisma.user.findUnique({
      where: { id: lead.salespersonId },
      select: { name: true, email: true },
    });
    assignedSalesperson = sp ? sp.name || sp.email : "";
  }

  return { stageName, assignedSalesperson };
}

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

  const secret = process.env.GOOGLE_SHEET_WEBHOOK_SECRET?.trim() || "";
  const timeoutMs = options?.timeoutMs ?? 8000;
  const retryDelayMs = options?.retryDelayMs ?? 500;

  try {
    const url = new URL(rawUrl);
    if (secret && !url.searchParams.has("secret")) {
      url.searchParams.set("secret", secret);
    }

    const { stageName, assignedSalesperson } = await resolveRelations(lead);
    const createdAtIso = lead.createdAt
      ? new Date(lead.createdAt).toISOString()
      : new Date().toISOString();

    const baseName = lead.name?.trim() || lead.institutionName?.trim() || "";
    const contact = lead.contactName?.trim();
    const formattedName =
      contact && baseName && !baseName.toLowerCase().includes(contact.toLowerCase())
        ? `${baseName} (${contact})`
        : baseName || contact || "";

    const payload: Record<string, string> = {
      ...(secret ? { secret } : {}),
      leadId: lead.id,
      createdAt: createdAtIso,
      name: formattedName,
      phone: lead.phone?.trim() || lead.mobile?.trim() || "",
      email: lead.email?.trim() || "",
      source: lead.source?.trim() || "",
      status: stageName,
      assignedSalesperson,
      notes: stripHtml(lead.description || ""),
    };

    const maxAttempts = 2; // initial attempt + 1 retry on network error or 5xx
    let lastStatus: number | undefined;
    let lastError = "Unknown error";

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetch(url.toString(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        clearTimeout(timer);
        lastStatus = res.status;

        if (res.ok) {
          try {
            await prisma.lead.update({
              where: { id: lead.id },
              data: { sheetSynced: true },
            });
          } catch (dbErr) {
            console.error("[google-sheets-backup] Failed to persist sheetSynced flag:", dbErr);
          }
          return { ok: true, attempts: attempt, status: res.status };
        }

        const errText = await res.text().catch(() => "");
        lastError = `Webhook returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`;

        // Only retry on 5xx server errors
        if (res.status < 500 || attempt === maxAttempts) {
          console.error(`[google-sheets-backup] Lead ${lead.id} sync failed (${lastError})`);
          return { ok: false, attempts: attempt, status: res.status, error: lastError };
        }
      } catch (err) {
        clearTimeout(timer);
        lastError = err instanceof Error ? err.message : String(err);
        if (attempt === maxAttempts) {
          console.error(
            `[google-sheets-backup] Lead ${lead.id} sync failed after ${attempt} attempts:`,
            lastError
          );
          return { ok: false, attempts: attempt, status: lastStatus, error: lastError };
        }
      }

      await new Promise((r) => setTimeout(r, retryDelayMs));
    }

    return { ok: false, attempts: maxAttempts, status: lastStatus, error: lastError };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[google-sheets-backup] Lead ${lead.id} unexpected failure:`, msg);
    return { ok: false, error: msg };
  }
}

/** Fire-and-forget wrapper so lead creation never blocks on or fails from webhook latency. */
export function triggerLeadSheetBackup(lead: SheetBackupLeadInput): void {
  void syncLeadToGoogleSheet(lead).catch((err) => {
    console.error(`[google-sheets-backup] Unhandled error for lead ${lead.id}:`, err);
  });
}
