"use client";

import { useState, useTransition, useEffect } from "react";
import {
  Mail,
  CalendarDays,
  FileSpreadsheet,
  RefreshCw,
  Unplug,
  CheckCircle2,
  AlertTriangle,
  Plug,
  Copy,
  ExternalLink,
  Plus,
  Link2,
} from "lucide-react";
import { useToast } from "@/components/ui/toast";
import {
  disconnectGoogle,
  syncGmailNow,
  syncCalendarNow,
  saveBackupSheet,
  createBackupSheetNow,
  syncSheetsNow,
  disconnectBackupSheet,
} from "@/app/actions/integrations";
import { formatIST } from "@/lib/ist";
import { useRouter } from "next/navigation";
import { Hl } from "@/components/brand/Highlight";

const ERROR_MESSAGES: Record<string, string> = {
  notconfigured: "Google OAuth isn't configured yet. Add AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET to .env.",
  oauth: "Sign-in verification failed. Please try connecting again.",
  exchange: "Google rejected the connection. Check your OAuth credentials and redirect URI.",
  norefresh:
    "Connected, but Google didn't return a refresh token. Remove the app's access in your Google account, then connect again.",
  access_denied: "You declined the Google permissions. Connect again and allow access.",
};

export function IntegrationsClient({
  status,
  configured,
  redirectUri,
  notice,
}: {
  configured: boolean;
  redirectUri: string;
  notice: string | null;
  status: {
    email: string;
    gmailConnected: boolean;
    calendarConnected: boolean;
    sheetsConnected: boolean;
    backupSheetId: string | null;
    backupSheetUrl: string | null;
    backupSheetWebhookUrl: string | null;
    needsReconnect: boolean;
    lastGmailSyncAt: string | null;
    lastCalendarSyncAt: string | null;
    lastSheetSyncAt: string | null;
  };
}) {
  const { toast } = useToast();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [sheetInput, setSheetInput] = useState(
    status.backupSheetUrl || status.backupSheetWebhookUrl || ""
  );

  useEffect(() => {
    setSheetInput(status.backupSheetUrl || status.backupSheetWebhookUrl || "");
  }, [status.backupSheetUrl, status.backupSheetWebhookUrl]);

  // Surface the OAuth redirect result once.
  useEffect(() => {
    if (!notice) return;
    if (notice === "connected") {
      toast({ title: "Google connected", message: "Gmail, Calendar, and Sheets are ready." });
    } else {
      toast({
        kind: "danger",
        title: "Could not connect Google",
        message: ERROR_MESSAGES[notice] || "Please try again.",
      });
    }
    router.replace("/settings/integrations");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);

  const anyConnected =
    (status.gmailConnected || status.calendarConnected || status.sheetsConnected) &&
    !status.needsReconnect;
  const googleSheetsAuthorized = status.sheetsConnected && !status.needsReconnect;
  const hasLinkedDestination = Boolean(status.backupSheetId || status.backupSheetWebhookUrl);
  const sheetReady = Boolean(
    status.backupSheetWebhookUrl || (status.backupSheetId && googleSheetsAuthorized)
  );
  const needsSheetsAuth = Boolean(status.backupSheetId && !googleSheetsAuthorized);

  return (
    <div className="mx-auto w-full max-w-4xl p-6">
      <h1 className="mb-1 text-xl font-bold tracking-tight text-gray-900">
        My <Hl>Integrations</Hl>
      </h1>
      <p className="mb-5 text-md text-gray-500">{status.email}</p>

      {!configured && (
        <div className="o-card o-card-yellow mb-4 p-4">
          <div className="flex items-center gap-2 text-md font-bold text-gray-800">
            <AlertTriangle size={16} className="text-o-warning" /> Google OAuth not configured
          </div>
          <p className="mt-1 text-sm font-medium text-gray-600">
            To enable Gmail, Calendar &amp; Sheets OAuth, add your Google OAuth credentials to <b>.env</b> and register
            this redirect URI in the Google Cloud console:
          </p>
          <button
            className="mt-2 inline-flex items-center gap-1.5 rounded-o border border-gray-300 bg-white px-2 py-1 text-sm font-semibold text-gray-700"
            onClick={() => {
              navigator.clipboard?.writeText(redirectUri);
              toast({ title: "Copied" });
            }}
          >
            <Copy size={13} /> {redirectUri}
          </button>
        </div>
      )}

      {status.needsReconnect && configured && (
        <div
          className="mb-4 flex items-center gap-2 rounded-o border-l-4 bg-amber-50 p-3 text-md"
          style={{ borderLeftColor: "var(--o-warning)" }}
        >
          <AlertTriangle size={16} style={{ color: "var(--o-warning)" }} />
          Your Google connection expired. Click “Connect Google” to re-authorize.
        </div>
      )}

      <div className="flex flex-col gap-3">
        <IntegrationRow
          icon={<Mail size={18} />}
          title="Gmail"
          desc="Send emails from the chatter and sync replies into leads."
          connected={status.gmailConnected && !status.needsReconnect}
          configured={configured}
          lastSync={status.lastGmailSyncAt}
          onSync={() =>
            start(async () => {
              const res = await syncGmailNow();
              if (res.ok) toast({ title: "Synced", message: `${res.data?.count ?? 0} new message(s).` });
              else toast({ kind: "danger", title: "Sync failed", message: res.error });
              router.refresh();
            })
          }
          pending={pending}
        />

        <IntegrationRow
          icon={<CalendarDays size={18} />}
          title="Google Calendar & Meet"
          desc="Create events with Meet links and keep meetings in two-way sync."
          connected={status.calendarConnected && !status.needsReconnect}
          configured={configured}
          lastSync={status.lastCalendarSyncAt}
          onSync={() =>
            start(async () => {
              const res = await syncCalendarNow();
              if (res.ok) toast({ title: "Calendar synced", message: `${res.data?.count ?? 0} change(s).` });
              else toast({ kind: "danger", title: "Sync failed", message: res.error });
              router.refresh();
            })
          }
          pending={pending}
        />

        {/* Personal Google Sheets Lead Backup card */}
        <div className="o-card flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-center gap-4">
            <span className="flex h-10 w-10 items-center justify-center rounded-o bg-gray-100 text-brand">
              <FileSpreadsheet size={18} />
            </span>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-md font-semibold text-gray-800">Google Sheets Backup</span>
                {sheetReady ? (
                  <span className="flex items-center gap-1 text-sm text-o-success">
                    <CheckCircle2 size={14} /> Connected
                  </span>
                ) : needsSheetsAuth ? (
                  <span className="flex items-center gap-1 text-sm text-amber-600">
                    <AlertTriangle size={14} /> Authorize Sheets access
                  </span>
                ) : (
                  <span className="text-sm text-gray-400">Not connected</span>
                )}
              </div>
              <div className="text-sm text-gray-500">
                Connect your own Google Sheet to automatically back up new leads and sync existing leads.
              </div>
              {status.lastSheetSyncAt && (
                <div className="text-xs text-gray-400">Last sync: {formatIST(status.lastSheetSyncAt)}</div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {status.backupSheetUrl && (
                <a
                  href={status.backupSheetUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="o-btn o-btn-secondary"
                >
                  <ExternalLink size={14} /> Open Sheet
                </a>
              )}

              {sheetReady ? (
                <button
                  type="button"
                  className="o-btn o-btn-secondary"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await syncSheetsNow();
                      if (res.ok) {
                        toast({
                          title: "Sheet synced",
                          message: `Backed up ${res.data?.count ?? 0} new row(s) (${res.data?.total ?? 0} total leads in scope).`,
                        });
                      } else {
                        toast({ kind: "danger", title: "Sheet sync failed", message: res.error });
                      }
                      router.refresh();
                    })
                  }
                >
                  <RefreshCw size={14} className={pending ? "animate-spin" : ""} /> Sync now
                </button>
              ) : !googleSheetsAuthorized ? (
                <a
                  href={configured ? "/api/google/connect" : undefined}
                  aria-disabled={!configured}
                  className={`o-btn o-btn-primary ${!configured ? "pointer-events-none opacity-50" : ""}`}
                >
                  <Plug size={14} /> Connect
                </a>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-2 border-t border-gray-100 pt-3 sm:flex-row sm:items-center">
            <div className="flex flex-1 items-center gap-2">
              <Link2 size={14} className="shrink-0 text-gray-400" />
              <input
                type="text"
                className="o-input flex-1 text-sm"
                placeholder="Paste your Google Sheet URL, Sheet ID, or Apps Script Webhook URL…"
                value={sheetInput}
                onChange={(e) => setSheetInput(e.target.value)}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="o-btn o-btn-primary"
                disabled={pending || !sheetInput.trim()}
                onClick={() =>
                  start(async () => {
                    const res = await saveBackupSheet(sheetInput);
                    if (res.ok) {
                      toast({
                        title: "Backup destination saved",
                        message:
                          res.data?.kind === "sheet"
                            ? "Google Sheet linked. Click Sync now to back up your leads."
                            : "Webhook URL saved. New leads will append automatically.",
                      });
                    } else {
                      toast({ kind: "danger", title: "Invalid link", message: res.error });
                    }
                    router.refresh();
                  })
                }
              >
                Save Sheet
              </button>

              {googleSheetsAuthorized && (
                <button
                  type="button"
                  className="o-btn o-btn-secondary"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const res = await createBackupSheetNow();
                      if (res.ok) {
                        toast({
                          title: "Created & synced your sheet",
                          message: `Backed up ${res.data?.count ?? 0} lead(s) to your new Google Sheet.`,
                        });
                      } else {
                        toast({ kind: "danger", title: "Could not create sheet", message: res.error });
                      }
                      router.refresh();
                    })
                  }
                >
                  <Plus size={14} /> Create My Sheet
                </button>
              )}

              {hasLinkedDestination && (
                <button
                  type="button"
                  className="o-btn o-btn-ghost text-gray-500 hover:text-o-danger"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      await disconnectBackupSheet();
                      setSheetInput("");
                      toast({ title: "Backup sheet unlinked" });
                      router.refresh();
                    })
                  }
                >
                  Unlink
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <a
          href={configured ? "/api/google/connect" : undefined}
          aria-disabled={!configured}
          className={`o-btn o-btn-primary ${!configured ? "pointer-events-none opacity-50" : ""}`}
        >
          <Plug size={14} /> {anyConnected ? "Reconnect Google" : "Connect Google"}
        </a>
        {anyConnected && (
          <button
            className="o-btn o-btn-secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                if (!confirm("Disconnect Google? Email, calendar, and sheet sync will stop.")) return;
                await disconnectGoogle();
                toast({ title: "Google disconnected" });
                router.refresh();
              })
            }
          >
            <Unplug size={14} /> Disconnect
          </button>
        )}
      </div>

      <p className="mt-3 text-sm font-medium text-gray-400">
        Each person connects their own Google account and personal backup sheet here — emails send from your address,
        meetings land in your calendar, and leads back up to your sheet.
      </p>
    </div>
  );
}

function IntegrationRow({
  icon,
  title,
  desc,
  connected,
  configured,
  lastSync,
  onSync,
  pending,
}: {
  icon: React.ReactNode;
  title: string;
  desc: string;
  connected: boolean;
  configured: boolean;
  lastSync: string | null;
  onSync: () => void;
  pending: boolean;
}) {
  return (
    <div className="o-card flex items-center gap-4 p-4">
      <span className="flex h-10 w-10 items-center justify-center rounded-o bg-gray-100 text-brand">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-md font-semibold text-gray-800">{title}</span>
          {connected ? (
            <span className="flex items-center gap-1 text-sm text-o-success">
              <CheckCircle2 size={14} /> Connected
            </span>
          ) : (
            <span className="text-sm text-gray-400">Not connected</span>
          )}
        </div>
        <div className="text-sm text-gray-500">{desc}</div>
        {lastSync && <div className="text-xs text-gray-400">Last sync: {formatIST(lastSync)}</div>}
      </div>
      {connected ? (
        <button className="o-btn o-btn-secondary" disabled={pending} onClick={onSync}>
          <RefreshCw size={14} className={pending ? "animate-spin" : ""} /> Sync now
        </button>
      ) : (
        <a
          href={configured ? "/api/google/connect" : undefined}
          aria-disabled={!configured}
          className={`o-btn o-btn-primary ${!configured ? "pointer-events-none opacity-50" : ""}`}
        >
          <Plug size={14} /> Connect
        </a>
      )}
    </div>
  );
}
