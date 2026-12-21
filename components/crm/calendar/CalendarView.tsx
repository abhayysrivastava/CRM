"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import interactionPlugin from "@fullcalendar/interaction";
import type { EventClickArg, DateSelectArg } from "@fullcalendar/core";
import { formatInTimeZone } from "date-fns-tz";
import { ScheduleMeetingDialog } from "@/components/crm/form/ScheduleMeetingDialog";
import { APP_TZ, istToUtc } from "@/lib/ist";
import { Hl } from "@/components/brand/Highlight";

export type CalEvent = {
  id: string;
  title: string;
  start: string;
  end: string;
  kind: "meeting" | "activity" | "busy";
  activityType?: string;
  leadId?: string;
  meetLink?: string | null;
  htmlLink?: string | null;
};

// Vivid palette — meetings deep blue, Google Calendar Meets teal, activities by type, busy grey.
const EVENT_COLOR: Record<string, { bg: string; text: string }> = {
  meeting: { bg: "#15367A", text: "#fff" },
  googleMeet: { bg: "#0F766E", text: "#fff" },
  CALL: { bg: "#0EA5E9", text: "#fff" },
  EMAIL: { bg: "#EC4899", text: "#fff" },
  MEETING: { bg: "#F59E0B", text: "#fff" },
  TODO: { bg: "#10B981", text: "#fff" },
  FOLLOW_UP: { bg: "#14B8A6", text: "#fff" },
  busy: { bg: "#CBD0E0", text: "#3A3F55" },
};

function colorFor(e: CalEvent) {
  if (e.kind === "meeting") return EVENT_COLOR.meeting;
  if (e.kind === "busy") return e.meetLink ? EVENT_COLOR.googleMeet : EVENT_COLOR.busy;
  return EVENT_COLOR[e.activityType || "TODO"] || EVENT_COLOR.TODO;
}

/** Convert an ISO instant to naive IST wall-clock string so FullCalendar renders exact IST under timeZone="UTC". */
function toIstWallClock(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso; // all-day event
  return formatInTimeZone(new Date(iso), APP_TZ, "yyyy-MM-dd'T'HH:mm:ss");
}

export function CalendarView({
  events,
  leads,
}: {
  events: CalEvent[];
  leads: { id: string; name: string; institutionName: string; email: string | null }[];
}) {
  const router = useRouter();
  const [meetOpen, setMeetOpen] = useState(false);
  const [presetStart, setPresetStart] = useState<Date | null>(null);
  const [leadId, setLeadId] = useState<string>(leads[0]?.id || "");

  const fcEvents = events.map((e) => {
    const c = colorFor(e);
    return {
      id: e.id,
      title: e.title,
      start: toIstWallClock(e.start),
      end: toIstWallClock(e.end),
      backgroundColor: c.bg,
      borderColor: c.bg,
      textColor: c.text,
      editable: e.kind === "meeting",
      extendedProps: { kind: e.kind, leadId: e.leadId, meetLink: e.meetLink, htmlLink: e.htmlLink },
    };
  });

  function onEventClick(arg: EventClickArg) {
    const targetLeadId = arg.event.extendedProps.leadId as string | undefined;
    if (targetLeadId) {
      router.push(`/crm/leads/${targetLeadId}`);
      return;
    }
    const meetLink = arg.event.extendedProps.meetLink as string | undefined;
    const htmlLink = arg.event.extendedProps.htmlLink as string | undefined;
    const url = meetLink || htmlLink;
    if (url) window.open(url, "_blank", "noopener,noreferrer");
  }

  function onSelect(arg: DateSelectArg) {
    // FullCalendar uses timeZone="UTC" over IST wall-clock strings, so strip trailing Z and parse as IST.
    const wall = arg.startStr.slice(0, 19);
    setPresetStart(wall.includes("T") ? istToUtc(wall) : istToUtc(`${wall}T09:00:00`));
    setMeetOpen(true);
  }

  const selectedLead = leads.find((l) => l.id === leadId);

  return (
    <div className="h-full overflow-auto p-4" style={{ background: "var(--o-lavender)" }}>
      <h1 className="mb-3 text-2xl font-bold tracking-tight text-gray-900">
        Your <Hl>schedule</Hl>, in colour.
      </h1>
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="flex items-center gap-1"><Dot c="#15367A" /> Meeting</span>
        <span className="flex items-center gap-1"><Dot c="#0F766E" /> Google Meet (Calendar)</span>
        <span className="flex items-center gap-1"><Dot c="#0EA5E9" /> Call</span>
        <span className="flex items-center gap-1"><Dot c="#EC4899" /> Email</span>
        <span className="flex items-center gap-1"><Dot c="#F59E0B" /> Meeting activity</span>
        <span className="flex items-center gap-1"><Dot c="#10B981" /> To-Do</span>
        <span className="flex items-center gap-1"><Dot c="#14B8A6" /> Follow-up</span>
        <span className="flex items-center gap-1"><Dot c="#CBD0E0" /> Google (busy)</span>
        <div className="ml-auto flex items-center gap-2">
          <span className="text-gray-500">New meeting for:</span>
          <select className="o-select w-56" value={leadId} onChange={(e) => setLeadId(e.target.value)}>
            {leads.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </div>
      </div>
      <div className="o-card bg-white p-3">
      <FullCalendar
        plugins={[dayGridPlugin, timeGridPlugin, interactionPlugin]}
        initialView="timeGridWeek"
        headerToolbar={{ left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay" }}
        timeZone="UTC"
        now={() => formatInTimeZone(new Date(), APP_TZ, "yyyy-MM-dd'T'HH:mm:ss")}
        selectable
        selectMirror
        nowIndicator
        expandRows
        height={680}
        dayMaxEvents={false}
        dayMaxEventRows={false}
        slotEventOverlap={false}
        eventMinHeight={28}
        displayEventEnd
        slotMinTime="00:00:00"
        slotMaxTime="24:00:00"
        scrollTime="08:00:00"
        allDaySlot
        eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
        events={fcEvents}
        eventClick={onEventClick}
        select={onSelect}
        eventContent={renderEvent}
      />
      </div>

      {selectedLead && (
        <ScheduleMeetingDialog
          leadId={selectedLead.id}
          institutionName={selectedLead.institutionName}
          defaultAttendees={[selectedLead.email].filter(Boolean) as string[]}
          defaultStart={presetStart}
          open={meetOpen}
          onOpenChange={(o) => {
            setMeetOpen(o);
            if (!o) setPresetStart(null);
          }}
          key={presetStart?.toISOString() || "new"}
        />
      )}
    </div>
  );
}

function Dot({ c }: { c: string }) {
  return <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />;
}

function renderEvent(arg: { timeText: string; event: { title: string; extendedProps: Record<string, unknown> } }) {
  const meetLink = arg.event.extendedProps.meetLink as string | null | undefined;
  return (
    <div className="flex flex-col gap-0.5 px-0.5 py-0.5 leading-tight">
      <div className="flex items-center justify-between gap-1 text-[10px] font-semibold opacity-90">
        <span>{arg.timeText}</span>
        {meetLink && (
          <a
            href={meetLink}
            target="_blank"
            rel="noreferrer"
            title="Join Google Meet"
            onClick={(e) => e.stopPropagation()}
            className="rounded bg-white/20 px-1 py-0.2 text-[9px] font-bold text-white hover:bg-white/30"
          >
            🎥 Join
          </a>
        )}
      </div>
      <div className="whitespace-normal break-words text-[11px] font-semibold">{arg.event.title}</div>
    </div>
  );
}
