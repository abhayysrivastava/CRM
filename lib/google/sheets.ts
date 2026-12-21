import { google, type sheets_v4 } from "googleapis";
import { prisma } from "@/lib/db";
import { withGoogle } from "@/lib/google/auth";
import { seesAll, seesOwnTeam } from "@/lib/roles";

export const BACKUP_HEADERS = [
  "Lead ID",
  "Created At",
  "Name",
  "Phone",
  "Email",
  "Source",
  "Status",
  "Assigned Salesperson",
  "Notes",
] as const;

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

export function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSheetDestination(input: string): {
  kind: "sheet" | "webhook";
  spreadsheetId?: string;
  sheetUrl?: string;
  webhookUrl?: string;
} | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) {
    const id = urlMatch[1];
    return {
      kind: "sheet",
      spreadsheetId: id,
      sheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`,
    };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return { kind: "webhook", webhookUrl: trimmed };
  }

  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return {
      kind: "sheet",
      spreadsheetId: trimmed,
      sheetUrl: `https://docs.google.com/spreadsheets/d/${trimmed}/edit`,
    };
  }

  return null;
}

export async function resolveLeadRelations(lead: SheetBackupLeadInput) {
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

export async function formatLeadForSheet(lead: SheetBackupLeadInput) {
  const { stageName, assignedSalesperson } = await resolveLeadRelations(lead);
  const createdAt = lead.createdAt
    ? new Date(lead.createdAt).toISOString()
    : new Date().toISOString();

  const baseName = lead.name?.trim() || lead.institutionName?.trim() || "";
  const contact = lead.contactName?.trim();
  const name =
    contact && baseName && !baseName.toLowerCase().includes(contact.toLowerCase())
      ? `${baseName} (${contact})`
      : baseName || contact || "";

  const phone = lead.phone?.trim() || lead.mobile?.trim() || "";
  const email = lead.email?.trim() || "";
  const source = lead.source?.trim() || "";
  const notes = stripHtml(lead.description || "");

  return {
    flat: {
      leadId: lead.id,
      createdAt,
      name,
      phone,
      email,
      source,
      status: stageName,
      assignedSalesperson,
      notes,
    },
    row: [lead.id, createdAt, name, phone, email, source, stageName, assignedSalesperson, notes],
  };
}

function quoteSheetTab(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

async function getFirstSheetTitle(sheets: sheets_v4.Sheets, spreadsheetId: string): Promise<string> {
  const meta = await sheets.spreadsheets.get({
    spreadsheetId,
    fields: "sheets.properties.title",
  });
  return meta.data.sheets?.[0]?.properties?.title || "Sheet1";
}

async function ensureHeadersAndGetExistingIds(
  sheets: sheets_v4.Sheets,
  spreadsheetId: string,
  tabTitle: string
): Promise<Set<string>> {
  const tab = quoteSheetTab(tabTitle);
  const headerRes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${tab}!A1:I1`,
  });
  const firstRow = headerRes.data.values?.[0] || [];
  if (firstRow.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: `${tab}!A1:I1`,
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [[...BACKUP_HEADERS]] },
    });
  }

  const colARes = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${tab}!A2:A`,
  });
  const ids = new Set<string>();
  for (const row of colARes.data.values || []) {
    if (row[0]) ids.add(String(row[0]).trim());
  }
  return ids;
}

/** Create a brand-new backup spreadsheet in the user's Google Drive with formatted headers. */
export async function createUserBackupSheet(userId: string): Promise<{ spreadsheetId: string; url: string }> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { name: true, email: true },
  });
  const label = user.name?.trim() || user.email.split("@")[0];
  const title = `Core5 CRM Leads Backup - ${label}`;

  return withGoogle(userId, async (auth) => {
    const sheets = google.sheets({ version: "v4", auth });
    const created = await sheets.spreadsheets.create({
      requestBody: {
        properties: { title },
        sheets: [
          {
            properties: {
              title: "Leads Backup",
              gridProperties: { frozenRowCount: 1 },
            },
          },
        ],
      },
    });

    const spreadsheetId = created.data.spreadsheetId!;
    const sheetId = created.data.sheets?.[0]?.properties?.sheetId ?? 0;
    const url = created.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

    await sheets.spreadsheets.values.update({
      spreadsheetId,
      range: "'Leads Backup'!A1:I1",
      valueInputOption: "USER_ENTERED",
      requestBody: { values: [[...BACKUP_HEADERS]] },
    });

    await sheets.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [
          {
            repeatCell: {
              range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 9 },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.043, green: 0.122, blue: 0.357 },
                  textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } },
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat)",
            },
          },
        ],
      },
    });

    await prisma.user.update({
      where: { id: userId },
      data: {
        backupSheetId: spreadsheetId,
        backupSheetUrl: url,
        sheetsConnected: true,
      },
    });

    return { spreadsheetId, url };
  });
}

/** Post a single lead to a custom per-user or global webhook URL with 1 retry. */
export async function postLeadToWebhook(
  lead: SheetBackupLeadInput,
  webhookUrl: string,
  secret?: string,
  options?: { timeoutMs?: number; retryDelayMs?: number }
): Promise<{ ok: boolean; attempts: number; status?: number; error?: string }> {
  const timeoutMs = options?.timeoutMs ?? 8000;
  const retryDelayMs = options?.retryDelayMs ?? 500;
  const url = new URL(webhookUrl);
  if (secret && !url.searchParams.has("secret")) {
    url.searchParams.set("secret", secret);
  }

  const { flat } = await formatLeadForSheet(lead);
  const payload = secret ? { secret, ...flat } : flat;

  const maxAttempts = 2;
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
      if (res.ok) return { ok: true, attempts: attempt, status: res.status };
      const errText = await res.text().catch(() => "");
      lastError = `Webhook returned HTTP ${res.status}${errText ? `: ${errText.slice(0, 200)}` : ""}`;
      if (res.status < 500 || attempt === maxAttempts) {
        return { ok: false, attempts: attempt, status: res.status, error: lastError };
      }
    } catch (err) {
      clearTimeout(timer);
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === maxAttempts) {
        return { ok: false, attempts: attempt, status: lastStatus, error: lastError };
      }
    }
    await new Promise((r) => setTimeout(r, retryDelayMs));
  }

  return { ok: false, attempts: maxAttempts, status: lastStatus, error: lastError };
}

/** Backfill / sync all scoped CRM leads to the current user's connected sheet or webhook. */
export async function syncLeadsToUserSheet(userId: string): Promise<{ count: number; total: number }> {
  const user = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      role: true,
      teamId: true,
      sheetsConnected: true,
      backupSheetId: true,
      backupSheetWebhookUrl: true,
    },
  });

  if (!user.backupSheetId && !user.backupSheetWebhookUrl) {
    throw new Error("Connect a Google Sheet or webhook URL first.");
  }

  let scopeWhere: { salespersonId?: { in: string[] } } | undefined;
  if (!seesAll(user.role)) {
    if (seesOwnTeam(user.role) && user.teamId) {
      const members = await prisma.user.findMany({
        where: { teamId: user.teamId },
        select: { id: true },
      });
      const ids = members.length ? Array.from(new Set([user.id, ...members.map((m) => m.id)])) : [user.id];
      scopeWhere = { salespersonId: { in: ids } };
    } else {
      scopeWhere = { salespersonId: { in: [user.id] } };
    }
  }
  const leads = await prisma.lead.findMany({
    where: { active: true, ...(scopeWhere || {}) },
    include: {
      stage: { select: { name: true } },
      salesperson: { select: { name: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
    take: 2000,
  });

  if (user.backupSheetId) {
    if (!user.sheetsConnected) {
      throw new Error("Click Reconnect Google to grant Google Sheets permission.");
    }
    const spreadsheetId = user.backupSheetId;
    const inserted = await withGoogle(userId, async (auth) => {
      const sheets = google.sheets({ version: "v4", auth });
      const tabTitle = await getFirstSheetTitle(sheets, spreadsheetId);
      const existingIds = await ensureHeadersAndGetExistingIds(sheets, spreadsheetId, tabTitle);

      const missing = leads.filter((l) => !existingIds.has(l.id));
      if (missing.length > 0) {
        const values = await Promise.all(missing.map(async (l) => (await formatLeadForSheet(l)).row));
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: `${quoteSheetTab(tabTitle)}!A1`,
          valueInputOption: "USER_ENTERED",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values },
        });
      }
      return missing.length;
    });

    await prisma.user.update({
      where: { id: userId },
      data: { lastSheetSyncAt: new Date() },
    });
    return { count: inserted, total: leads.length };
  }

  // Webhook fallback per-user
  let sent = 0;
  for (const lead of leads) {
    const res = await postLeadToWebhook(lead, user.backupSheetWebhookUrl!);
    if (res.ok) sent++;
  }
  await prisma.user.update({
    where: { id: userId },
    data: { lastSheetSyncAt: new Date() },
  });
  return { count: sent, total: leads.length };
}

/** Append one newly created lead to a specific user's configured backup sheet/webhook. */
export async function appendLeadToPersonalBackup(
  userId: string,
  lead: SheetBackupLeadInput
): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        sheetsConnected: true,
        needsReconnect: true,
        backupSheetId: true,
        backupSheetWebhookUrl: true,
      },
    });
    if (!user) return false;

    if (user.backupSheetId && user.sheetsConnected && !user.needsReconnect) {
      const spreadsheetId = user.backupSheetId;
      await withGoogle(user.id, async (auth) => {
        const sheets = google.sheets({ version: "v4", auth });
        const tabTitle = await getFirstSheetTitle(sheets, spreadsheetId);
        const existingIds = await ensureHeadersAndGetExistingIds(sheets, spreadsheetId, tabTitle);
        if (existingIds.has(lead.id)) return;
        const { row } = await formatLeadForSheet(lead);
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range: `${quoteSheetTab(tabTitle)}!A1`,
          valueInputOption: "USER_ENTERED",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values: [row] },
        });
      });
      await prisma.user.update({
        where: { id: user.id },
        data: { lastSheetSyncAt: new Date() },
      });
      return true;
    }

    if (user.backupSheetWebhookUrl) {
      const res = await postLeadToWebhook(lead, user.backupSheetWebhookUrl);
      if (res.ok) {
        await prisma.user.update({
          where: { id: user.id },
          data: { lastSheetSyncAt: new Date() },
        });
        return true;
      }
      console.error(`[google-sheets-backup] Personal webhook for user ${user.id} failed:`, res.error);
    }
    return false;
  } catch (err) {
    console.error(
      `[google-sheets-backup] Failed personal backup for user ${userId}, lead ${lead.id}:`,
      err instanceof Error ? err.message : err
    );
    return false;
  }
}
