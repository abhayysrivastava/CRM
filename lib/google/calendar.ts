import { google } from "googleapis";
import { v4 as uuid } from "uuid";
import { withGoogle } from "./auth";

export type CalendarEventInput = {
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  attendees?: string[];
  location?: string;
  addMeet?: boolean;
  calendarId?: string;
};

export type CalendarEventResult = {
  eventId: string;
  meetLink: string | null;
  htmlLink: string | null;
};

/** Insert an event on the user's calendar, optionally with a Google Meet link. */
export async function insertEvent(
  userId: string,
  input: CalendarEventInput
): Promise<CalendarEventResult> {
  return withGoogle(userId, async (auth) => {
    const calendar = google.calendar({ version: "v3", auth });
    const calendarId = input.calendarId || "primary";

    const res = await calendar.events.insert({
      calendarId,
      conferenceDataVersion: input.addMeet ? 1 : 0,
      sendUpdates: "all",
      requestBody: {
        summary: input.summary,
        description: input.description,
        location: input.location,
        start: { dateTime: input.start.toISOString(), timeZone: "UTC" },
        end: { dateTime: input.end.toISOString(), timeZone: "UTC" },
        attendees: (input.attendees || []).map((email) => ({ email })),
        ...(input.addMeet
          ? {
              conferenceData: {
                createRequest: {
                  requestId: uuid(),
                  conferenceSolutionKey: { type: "hangoutsMeet" },
                },
              },
            }
          : {}),
      },
    });

    const data = res.data;
    return {
      eventId: data.id as string,
      meetLink: data.hangoutLink ?? null,
      htmlLink: data.htmlLink ?? null,
    };
  });
}

export async function patchEvent(
  userId: string,
  calendarId: string,
  eventId: string,
  input: Partial<CalendarEventInput>
): Promise<void> {
  await withGoogle(userId, async (auth) => {
    const calendar = google.calendar({ version: "v3", auth });
    await calendar.events.patch({
      calendarId: calendarId || "primary",
      eventId,
      sendUpdates: "all",
      requestBody: {
        ...(input.summary ? { summary: input.summary } : {}),
        ...(input.description ? { description: input.description } : {}),
        ...(input.location ? { location: input.location } : {}),
        ...(input.start ? { start: { dateTime: input.start.toISOString(), timeZone: "UTC" } } : {}),
        ...(input.end ? { end: { dateTime: input.end.toISOString(), timeZone: "UTC" } } : {}),
        ...(input.attendees ? { attendees: input.attendees.map((email) => ({ email })) } : {}),
      },
    });
  });
}

export async function deleteEvent(
  userId: string,
  calendarId: string,
  eventId: string
): Promise<void> {
  await withGoogle(userId, async (auth) => {
    const calendar = google.calendar({ version: "v3", auth });
    try {
      await calendar.events.delete({
        calendarId: calendarId || "primary",
        eventId,
        sendUpdates: "all",
      });
    } catch (err: unknown) {
      const e = err as { code?: number };
      if (e.code !== 404 && e.code !== 410) throw err;
    }
  });
}

/** Read-only list of events in a time range (for the calendar's grey / Google Meet overlay). */
export async function listBusyEvents(
  userId: string,
  timeMin: Date,
  timeMax: Date
): Promise<{ id: string; summary: string; start: string; end: string; meetLink: string | null; htmlLink: string | null }[]> {
  return withGoogle(userId, async (auth) => {
    const calendar = google.calendar({ version: "v3", auth });
    const res = await calendar.events.list({
      calendarId: "primary",
      singleEvents: true,
      orderBy: "startTime",
      timeMin: timeMin.toISOString(),
      timeMax: timeMax.toISOString(),
      maxResults: 250,
    });
    return (res.data.items || [])
      .filter((e) => e.status !== "cancelled" && (e.start?.dateTime || e.start?.date))
      .map((e) => {
        const videoUri = e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
        return {
          id: e.id as string,
          summary: e.summary || "(busy)",
          start: (e.start?.dateTime || e.start?.date) as string,
          end: (e.end?.dateTime || e.end?.date) as string,
          meetLink: e.hangoutLink || videoUri || null,
          htmlLink: e.htmlLink || null,
        };
      });
  });
}

export type GoogleEvent = {
  id: string;
  status?: string | null;
  summary?: string | null;
  start?: Date | null;
  end?: Date | null;
  hangoutLink?: string | null;
  updated?: string | null;
};

/** Incremental list via syncToken. Returns events + nextSyncToken. */
export async function listEvents(
  userId: string,
  syncToken?: string | null
): Promise<{ events: GoogleEvent[]; nextSyncToken: string | null; invalidToken: boolean }> {
  return withGoogle(userId, async (auth) => {
    const calendar = google.calendar({ version: "v3", auth });
    const events: GoogleEvent[] = [];
    let pageToken: string | undefined;
    let nextSyncToken: string | null = null;

    try {
      do {
        const res = await calendar.events.list({
          calendarId: "primary",
          singleEvents: true,
          maxResults: 250,
          ...(syncToken
            ? { syncToken }
            : {
                timeMin: new Date(Date.now() - 7 * 86400000).toISOString(),
                timeMax: new Date(Date.now() + 60 * 86400000).toISOString(),
              }),
          ...(pageToken ? { pageToken } : {}),
        });
        for (const e of res.data.items || []) {
          events.push({
            id: e.id as string,
            status: e.status,
            summary: e.summary,
            start: e.start?.dateTime ? new Date(e.start.dateTime) : e.start?.date ? new Date(e.start.date) : null,
            end: e.end?.dateTime ? new Date(e.end.dateTime) : e.end?.date ? new Date(e.end.date) : null,
            hangoutLink: e.hangoutLink,
            updated: e.updated,
          });
        }
        pageToken = res.data.nextPageToken || undefined;
        if (res.data.nextSyncToken) nextSyncToken = res.data.nextSyncToken;
      } while (pageToken);
    } catch (err: unknown) {
      const e = err as { code?: number };
      if (e.code === 410) {
        // sync token expired -> caller should do a full resync
        return { events: [], nextSyncToken: null, invalidToken: true };
      }
      throw err;
    }

    return { events, nextSyncToken, invalidToken: false };
  });
}
