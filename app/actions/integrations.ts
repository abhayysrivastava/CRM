"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/rbac";
import { run, type ActionResult } from "@/lib/actionResult";
import { syncGmailForUser } from "@/lib/sync/gmail";
import { syncCalendarForUser } from "@/lib/sync/calendar";
import {
  createUserBackupSheet,
  parseSheetDestination,
  syncLeadsToUserSheet,
} from "@/lib/google/sheets";

export async function disconnectGoogle(): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        googleRefreshTokenEnc: null,
        gmailConnected: false,
        calendarConnected: false,
        sheetsConnected: false,
        gmailHistoryId: null,
        calendarSyncToken: null,
        needsReconnect: true,
      },
    });
    revalidatePath("/settings/integrations");
    return { ok: true };
  });
}

export async function syncGmailNow(): Promise<ActionResult<{ count: number }>> {
  return run(async () => {
    const user = await requireUser();
    const count = await syncGmailForUser(user.id);
    revalidatePath("/settings/integrations");
    return { ok: true, data: { count } };
  });
}

export async function syncCalendarNow(): Promise<ActionResult<{ count: number }>> {
  return run(async () => {
    const user = await requireUser();
    const count = await syncCalendarForUser(user.id);
    revalidatePath("/settings/integrations");
    revalidatePath("/crm/calendar");
    return { ok: true, data: { count } };
  });
}

export async function saveBackupSheet(
  input: string
): Promise<ActionResult<{ kind: "sheet" | "webhook"; url: string }>> {
  return run<{ kind: "sheet" | "webhook"; url: string }>(async () => {
    const user = await requireUser();
    const parsed = parseSheetDestination(input);
    if (!parsed) {
      throw new Error("Paste a valid Google Sheet link/ID or https:// webhook URL.");
    }

    if (parsed.kind === "sheet") {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          backupSheetId: parsed.spreadsheetId!,
          backupSheetUrl: parsed.sheetUrl!,
          backupSheetWebhookUrl: null,
        },
      });
      revalidatePath("/settings/integrations");
      return { ok: true, data: { kind: "sheet", url: parsed.sheetUrl! } };
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        backupSheetId: null,
        backupSheetUrl: null,
        backupSheetWebhookUrl: parsed.webhookUrl!,
      },
    });
    revalidatePath("/settings/integrations");
    return { ok: true, data: { kind: "webhook", url: parsed.webhookUrl! } };
  });
}

export async function createBackupSheetNow(): Promise<
  ActionResult<{ url: string; count: number; total: number }>
> {
  return run(async () => {
    const user = await requireUser();
    const { url } = await createUserBackupSheet(user.id);
    const synced = await syncLeadsToUserSheet(user.id);
    revalidatePath("/settings/integrations");
    return { ok: true, data: { url, count: synced.count, total: synced.total } };
  });
}

export async function syncSheetsNow(): Promise<ActionResult<{ count: number; total: number }>> {
  return run(async () => {
    const user = await requireUser();
    const res = await syncLeadsToUserSheet(user.id);
    revalidatePath("/settings/integrations");
    return { ok: true, data: res };
  });
}

export async function disconnectBackupSheet(): Promise<ActionResult> {
  return run(async () => {
    const user = await requireUser();
    await prisma.user.update({
      where: { id: user.id },
      data: {
        backupSheetId: null,
        backupSheetUrl: null,
        backupSheetWebhookUrl: null,
      },
    });
    revalidatePath("/settings/integrations");
    return { ok: true };
  });
}
