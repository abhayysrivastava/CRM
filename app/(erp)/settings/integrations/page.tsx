import { getCurrentUser } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { IntegrationsClient } from "@/components/settings/IntegrationsClient";
import { googleConfigured, googleRedirectUri } from "@/lib/google/oauth";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const user = (await getCurrentUser())!;
  const u = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
  const connected = searchParams.connected === "1";
  const error = typeof searchParams.error === "string" ? searchParams.error : null;

  return (
    <IntegrationsClient
      configured={googleConfigured()}
      redirectUri={googleRedirectUri()}
      notice={connected ? "connected" : error}
      status={{
        email: u.email,
        gmailConnected: u.gmailConnected,
        calendarConnected: u.calendarConnected,
        sheetsConnected: u.sheetsConnected,
        backupSheetId: u.backupSheetId,
        backupSheetUrl: u.backupSheetUrl,
        backupSheetWebhookUrl: u.backupSheetWebhookUrl,
        needsReconnect: u.needsReconnect,
        lastGmailSyncAt: u.lastGmailSyncAt?.toISOString() ?? null,
        lastCalendarSyncAt: u.lastCalendarSyncAt?.toISOString() ?? null,
        lastSheetSyncAt: u.lastSheetSyncAt?.toISOString() ?? null,
      }}
    />
  );
}
