import { prisma } from "@/lib/db";
import { insertEvent, patchEvent, deleteEvent } from "@/lib/google/calendar";
import { enqueueSyncJob } from "@/lib/syncQueue";
import { GoogleNotConnectedError } from "@/lib/google/auth";
import { formatIST } from "@/lib/ist";

export type CreateMeetingArgs = {
  leadId: string;
  organizerId: string;
  title: string;
  description?: string;
  start: Date;
  end: Date;
  attendees: string[];
  location?: string;
  addMeet?: boolean;
  isReminderOnly?: boolean;
};

export type MeetingGoogleResult = { ok: boolean; needsReconnect?: boolean };

/**
 * Creates a Meeting row first (so the CRM record always survives), then tries
 * to create the Google Calendar event. On failure the record stays and the job
 * is queued for retry.
 */
export async function createMeeting(
  args: CreateMeetingArgs
): Promise<{ meetingId: string; google: MeetingGoogleResult }> {
  const meeting = await prisma.meeting.create({
    data: {
      leadId: args.leadId,
      organizerId: args.organizerId,
      title: args.title,
      description: args.description,
      start: args.start,
      end: args.end,
      attendees: args.attendees,
      location: args.location,
      status: "PLANNED",
      isReminderOnly: args.isReminderOnly ?? false,
    },
  });

  await refreshLeadMeetingOn(args.leadId);

  // chatter entry
  await prisma.message.create({
    data: {
      leadId: args.leadId,
      authorId: args.organizerId,
      type: "MEETING",
      subject: args.title,
      body: `<p>Meeting scheduled for <b>${formatIST(args.start)}</b> (IST).</p>`,
    },
  });

  const google = await syncMeetingToGoogle(meeting.id);
  return { meetingId: meeting.id, google };
}

/** Push a meeting to Google Calendar (insert). */
export async function syncMeetingToGoogle(meetingId: string): Promise<MeetingGoogleResult> {
  const meeting = await prisma.meeting.findUnique({ where: { id: meetingId } });
  if (!meeting || !meeting.organizerId) return { ok: false };
  try {
    const res = await insertEvent(meeting.organizerId, {
      summary: meeting.title,
      description: meeting.description || undefined,
      start: meeting.start,
      end: meeting.end,
      attendees: meeting.attendees,
      location: meeting.location || undefined,
      addMeet: !meeting.isReminderOnly,
    });
    await prisma.meeting.update({
      where: { id: meetingId },
      data: {
        googleEventId: res.eventId,
        meetLink: res.meetLink,
        googleCalendarId: "primary",
      },
    });
    return { ok: true };
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) {
      await enqueueSyncJob(meeting.organizerId, "CALENDAR_INSERT", { meetingId });
      return { ok: false, needsReconnect: true };
    }
    await enqueueSyncJob(meeting.organizerId, "CALENDAR_INSERT", { meetingId });
    return { ok: false };
  }
}

export async function updateMeeting(
  meetingId: string,
  data: Partial<CreateMeetingArgs>
): Promise<MeetingGoogleResult> {
  const meeting = await prisma.meeting.update({
    where: { id: meetingId },
    data: {
      ...(data.title ? { title: data.title } : {}),
      ...(data.description !== undefined ? { description: data.description } : {}),
      ...(data.start ? { start: data.start, reminderSent: false } : {}),
      ...(data.end ? { end: data.end } : {}),
      ...(data.attendees ? { attendees: data.attendees } : {}),
      ...(data.location !== undefined ? { location: data.location } : {}),
    },
  });
  await refreshLeadMeetingOn(meeting.leadId);

  if (meeting.googleEventId && meeting.organizerId) {
    try {
      await patchEvent(meeting.organizerId, meeting.googleCalendarId || "primary", meeting.googleEventId, {
        summary: meeting.title,
        description: meeting.description || undefined,
        start: meeting.start,
        end: meeting.end,
        attendees: meeting.attendees,
        location: meeting.location || undefined,
      });
      return { ok: true };
    } catch {
      await enqueueSyncJob(meeting.organizerId, "CALENDAR_PATCH", { meetingId });
      return { ok: false };
    }
  }
  return { ok: true };
}

export async function cancelMeeting(meetingId: string): Promise<MeetingGoogleResult> {
  const meeting = await prisma.meeting.update({
    where: { id: meetingId },
    data: { status: "CANCELLED" },
  });
  await refreshLeadMeetingOn(meeting.leadId);
  if (meeting.googleEventId && meeting.organizerId) {
    try {
      await deleteEvent(meeting.organizerId, meeting.googleCalendarId || "primary", meeting.googleEventId);
      return { ok: true };
    } catch {
      await enqueueSyncJob(meeting.organizerId, "CALENDAR_DELETE", {
        eventId: meeting.googleEventId,
        calendarId: meeting.googleCalendarId,
      });
      return { ok: false };
    }
  }
  return { ok: true };
}

/** Recompute lead.meetingOn = start of the next upcoming planned meeting. */
export async function refreshLeadMeetingOn(leadId: string): Promise<void> {
  const next = await prisma.meeting.findFirst({
    where: { leadId, status: "PLANNED", start: { gte: new Date() } },
    orderBy: { start: "asc" },
  });
  await prisma.lead.update({
    where: { id: leadId },
    data: { meetingOn: next?.start ?? null },
  });
}
