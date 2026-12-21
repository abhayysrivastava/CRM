import nodemailer from "nodemailer";
import { prisma } from "@/lib/db";
import { sendEmail } from "@/lib/google/gmail";

export type ReminderDispatchDetail = {
  meetingId: string;
  title: string;
  status: "sent" | "failed" | "skipped";
  transport?: "gmail" | "smtp";
  reason?: string;
};

export type ReminderBatchResult = {
  checked: number;
  sent: number;
  failed: number;
  details: ReminderDispatchDetail[];
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatMeetingWindow(start: Date, end: Date): { dateLine: string; timeLine: string; shortTime: string } {
  const tz = process.env.REMINDER_TIMEZONE || "Asia/Kolkata";
  const dateFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timeFmt = new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
  const shortTime = timeFmt.format(start);
  return {
    dateLine: dateFmt.format(start),
    timeLine: `${shortTime} – ${timeFmt.format(end)} (${tz === "Asia/Kolkata" ? "IST" : tz})`,
    shortTime,
  };
}

function buildReminderHtml(params: {
  title: string;
  meetLink: string;
  dateLine: string;
  timeLine: string;
  attendeeNames: string[];
  leadName?: string | null;
  organizerName?: string | null;
  description?: string | null;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeLink = escapeHtml(params.meetLink);
  const safeDate = escapeHtml(params.dateLine);
  const safeTime = escapeHtml(params.timeLine);
  const safeLead = params.leadName ? escapeHtml(params.leadName) : "";
  const safeOrg = params.organizerName ? escapeHtml(params.organizerName) : "";
  const attendeesText =
    params.attendeeNames.length > 0
      ? params.attendeeNames.map((n) => escapeHtml(n)).join(", ")
      : "Invited participants";
  const safeDesc = params.description ? escapeHtml(params.description) : "";

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif; background:#f8fafc; padding:24px; color:#0f172a;">
      <div style="max-width:560px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:12px; overflow:hidden;">
        <div style="background:#0f172a; color:#ffffff; padding:18px 24px;">
          <div style="font-size:12px; letter-spacing:0.06em; text-transform:uppercase; color:#94a3b8;">Core5 CRM • Meeting Reminder</div>
          <h2 style="margin:6px 0 0; font-size:19px; font-weight:600;">${safeTitle}</h2>
        </div>
        <div style="padding:22px 24px; font-size:14px; line-height:1.55;">
          <p style="margin:0 0 16px; color:#334155;">Your scheduled Google Meet session is starting soon.</p>
          <table style="width:100%; border-collapse:collapse; margin-bottom:20px; background:#f8fafc; border-radius:8px;">
            <tr>
              <td style="padding:8px 12px; color:#64748b; width:120px; font-weight:500;">Date</td>
              <td style="padding:8px 12px; color:#0f172a; font-weight:600;">${safeDate}</td>
            </tr>
            <tr>
              <td style="padding:8px 12px; color:#64748b; font-weight:500;">Time</td>
              <td style="padding:8px 12px; color:#0f172a; font-weight:600;">${safeTime}</td>
            </tr>
            ${
              safeLead
                ? `<tr><td style="padding:8px 12px; color:#64748b; font-weight:500;">Lead</td><td style="padding:8px 12px; color:#0f172a;">${safeLead}</td></tr>`
                : ""
            }
            ${
              safeOrg
                ? `<tr><td style="padding:8px 12px; color:#64748b; font-weight:500;">Organizer</td><td style="padding:8px 12px; color:#0f172a;">${safeOrg}</td></tr>`
                : ""
            }
            <tr>
              <td style="padding:8px 12px; color:#64748b; font-weight:500; vertical-align:top;">Attendees</td>
              <td style="padding:8px 12px; color:#0f172a;">${attendeesText}</td>
            </tr>
          </table>
          ${safeDesc ? `<p style="margin:0 0 20px; color:#475569; white-space:pre-line;">${safeDesc}</p>` : ""}
          <div style="text-align:center; margin:24px 0;">
            <a href="${safeLink}" target="_blank" rel="noopener noreferrer"
               style="display:inline-block; background:#1a73e8; color:#ffffff; text-decoration:none; padding:12px 24px; border-radius:8px; font-weight:600; font-size:15px;">
              Join Google Meet
            </a>
          </div>
          <p style="margin:0; font-size:12px; color:#64748b; word-break:break-all;">
            Or open directly: <a href="${safeLink}" style="color:#1a73e8;">${safeLink}</a>
          </p>
        </div>
      </div>
    </div>
  `.trim();
}

function getSmtpTransporter() {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  const secure = process.env.SMTP_SECURE === "true" || port === 465;

  return nodemailer.createTransport({
    host,
    port,
    secure,
    auth: user && pass ? { user, pass } : undefined,
  });
}

async function resolveAttendeeLabels(emails: string[]): Promise<string[]> {
  if (emails.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { email: { in: emails, mode: "insensitive" } },
    select: { email: true, name: true },
  });
  const byEmail = new Map(users.map((u) => [u.email.toLowerCase(), u.name]));
  return emails.map((email) => {
    const name = byEmail.get(email.toLowerCase());
    return name ? `${name} (${email})` : email;
  });
}

/**
 * Find scheduled meetings with a Google Meet link starting within the reminder window
 * (default: next 16 minutes) whose reminder has not been sent yet, claim each once,
 * and email participants via connected Gmail or configured SMTP.
 */
export async function sendUpcomingMeetingReminders(options?: {
  leadMinutes?: number;
}): Promise<ReminderBatchResult> {
  const leadMinutes = options?.leadMinutes ?? 16;
  const now = new Date();
  const windowStart = new Date(now.getTime() - 2 * 60_000);
  const windowEnd = new Date(now.getTime() + leadMinutes * 60_000);

  const candidates = await prisma.meeting.findMany({
    where: {
      status: "PLANNED",
      isReminderOnly: false,
      reminderSent: false,
      meetLink: { not: null },
      start: { gte: windowStart, lte: windowEnd },
    },
    include: {
      lead: { select: { id: true, name: true, institutionName: true, email: true, contactName: true } },
      organizer: {
        select: {
          id: true,
          name: true,
          email: true,
          gmailConnected: true,
          needsReconnect: true,
        },
      },
    },
    orderBy: { start: "asc" },
    take: 50,
  });

  const smtp = getSmtpTransporter();
  const details: ReminderDispatchDetail[] = [];
  let sent = 0;
  let failed = 0;

  for (const m of candidates) {
    if (!m.meetLink) continue;

    // Collect unique valid recipient email addresses
    const rawRecipients = [
      ...(m.attendees || []),
      m.organizer?.email || "",
      m.lead.email || "",
    ];
    const recipients = Array.from(
      new Set(
        rawRecipients
          .map((e) => e.trim())
          .filter((e) => e.includes("@"))
      )
    );

    if (recipients.length === 0) {
      details.push({
        meetingId: m.id,
        title: m.title,
        status: "skipped",
        reason: "No valid attendee or organizer email addresses",
      });
      continue;
    }

    // Atomic single-send claim so concurrent cron runs never duplicate an email
    const claimed = await prisma.meeting.updateMany({
      where: { id: m.id, reminderSent: false },
      data: { reminderSent: true },
    });
    if (claimed.count === 0) continue;

    const { dateLine, timeLine, shortTime } = formatMeetingWindow(m.start, m.end);
    const attendeeLabels = await resolveAttendeeLabels(recipients);
    const leadLabel = m.lead.institutionName
      ? `${m.lead.name} (${m.lead.institutionName})`
      : m.lead.name;
    const subject = `Reminder: ${m.title} at ${shortTime}`;
    const html = buildReminderHtml({
      title: m.title,
      meetLink: m.meetLink,
      dateLine,
      timeLine,
      attendeeNames: attendeeLabels,
      leadName: leadLabel,
      organizerName: m.organizer?.name || m.organizer?.email || null,
      description: m.description,
    });

    let delivered = false;
    let transportUsed: "gmail" | "smtp" | undefined;
    let lastError = "No email transport configured (connect Gmail or configure SMTP_HOST)";

    // Prefer organizer's connected Gmail if healthy
    if (m.organizer && m.organizer.gmailConnected && !m.organizer.needsReconnect) {
      try {
        await sendEmail(m.organizer.id, {
          to: recipients,
          subject,
          html,
          fromName: m.organizer.name || "Core5 CRM",
          fromEmail: m.organizer.email,
        });
        delivered = true;
        transportUsed = "gmail";
      } catch (err) {
        lastError = err instanceof Error ? err.message : "Gmail send failed";
      }
    }

    // Fallback: another connected workspace admin's Gmail is NOT assumed; use SMTP if configured
    if (!delivered && smtp) {
      try {
        const fromAddr =
          process.env.SMTP_FROM?.trim() ||
          process.env.SMTP_USER?.trim() ||
          m.organizer?.email ||
          "no-reply@core5-crm.local";
        await smtp.sendMail({
          from: m.organizer?.name ? `"${m.organizer.name} via Core5 CRM" <${fromAddr}>` : fromAddr,
          to: recipients.join(", "),
          subject,
          html,
        });
        delivered = true;
        transportUsed = "smtp";
      } catch (err) {
        lastError = err instanceof Error ? err.message : "SMTP send failed";
      }
    }

    if (delivered) {
      sent += 1;
      details.push({ meetingId: m.id, title: m.title, status: "sent", transport: transportUsed });
      await prisma.$transaction([
        prisma.message.create({
          data: {
            leadId: m.leadId,
            authorId: m.organizerId ?? null,
            type: "SYSTEM",
            subject,
            toEmails: recipients,
            body: `Google Meet reminder sent for <b>${escapeHtml(m.title)}</b> (${escapeHtml(timeLine)}) to ${escapeHtml(recipients.join(", "))}.`,
          },
        }),
        prisma.lead.update({
          where: { id: m.leadId },
          data: { updatedAt: new Date() },
        }),
      ]);
    } else {
      // Revert claim so next run can retry once transport recovers
      await prisma.meeting.update({
        where: { id: m.id },
        data: { reminderSent: false },
      });
      failed += 1;
      details.push({
        meetingId: m.id,
        title: m.title,
        status: "failed",
        reason: lastError,
      });
    }
  }

  return {
    checked: candidates.length,
    sent,
    failed,
    details,
  };
}
