"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Phone, CalendarPlus, Mail, Trophy, ThumbsDown, Cloud, Check, ChevronLeft, ChevronRight,
  Video, X, Users, Globe, Smartphone, ArrowRightLeft, Trash2, Lock,
} from "lucide-react";
import type { LeadDetail } from "@/lib/leads/detail";
import { StatusBar } from "./StatusBar";
import { Chatter } from "./Chatter";
import { TagEditor } from "./TagEditor";
import { PriorityStars } from "@/components/crm/bits";
import { ChecklistPanel } from "@/components/crm/ChecklistPanel";
import { Avatar } from "@/components/ui/avatar";
import { RichText } from "@/components/ui/RichText";
import { useToast } from "@/components/ui/toast";
import { LogCallDialog } from "./LogCallDialog";
import { ScheduleMeetingDialog } from "./ScheduleMeetingDialog";
import { ScheduleActivityDialog } from "./ScheduleActivityDialog";
import { SendEmailDialog } from "./SendEmailDialog";
import { LostReasonDialog } from "@/components/crm/LostReasonDialog";
import { TransferLeadDialog } from "@/components/crm/TransferLeadDialog";
import { updateLeadFields, markLeadWon, deleteLead } from "@/app/actions/leads";
import { cancelMeetingAction } from "@/app/actions/meetings";
import { fx, originOf } from "@/lib/fx";
import { formatIST } from "@/lib/ist";
import { formatINR, cn } from "@/lib/utils";

type Meta = {
  stages: { id: string; name: string; isWon: boolean }[];
  salespeople: { id: string; name: string | null; email: string }[];
  tags: { id: string; name: string; color: number }[];
  templates: { id: string; name: string; subject: string; bodyHtml: string }[];
};

const INSTITUTION_TYPES = ["SCHOOL", "COLLEGE", "UNIVERSITY", "COACHING", "OTHER"];
const SOURCES = ["Cold call", "Referral", "Website", "Event"];

export function LeadForm({
  detail,
  meta,
  meId,
  isAdmin,
  neighbors,
  queryString,
}: {
  detail: LeadDetail;
  meta: Meta;
  meId: string;
  isAdmin: boolean;
  neighbors: { prevId: string | null; nextId: string | null; index: number; total: number };
  queryString: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { lead } = detail;

  const [form, setForm] = useState(() => extractForm(lead));
  const [original, setOriginal] = useState(() => extractForm(lead));
  const [saving, setSaving] = useState(false);
  const dirtyKeys = Object.keys(form).filter((k) => (form as never)[k] !== (original as never)[k]);
  const dirty = dirtyKeys.length > 0;

  const [callOpen, setCallOpen] = useState(false);
  const [meetOpen, setMeetOpen] = useState(false);
  const [actOpen, setActOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [lostOpen, setLostOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  // resync when server data changes
  useEffect(() => {
    const f = extractForm(lead);
    setForm(f);
    setOriginal(f);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id, lead.updatedAt]);

  const saveRef = useRef<ReturnType<typeof setTimeout>>();

  const save = useCallback(
    async (override?: Partial<typeof form>) => {
      const next = { ...form, ...override };
      const changed: Record<string, unknown> = {};
      for (const k of Object.keys(next)) {
        if ((next as never)[k] !== (original as never)[k]) changed[k] = (next as never)[k];
      }
      if (Object.keys(changed).length === 0) return;
      if ("expectedRevenue" in changed) changed.expectedRevenue = Number(changed.expectedRevenue) || 0;
      if ("probability" in changed) changed.probability = Math.max(0, Math.min(100, Number(changed.probability) || 0));
      if ("salespersonId" in changed && changed.salespersonId === "") changed.salespersonId = null;
      setSaving(true);
      const res = await updateLeadFields(lead.id, changed);
      setSaving(false);
      if (!res.ok) {
        toast({ kind: "danger", title: "Save failed", message: res.error });
        return;
      }
      setOriginal(next);
      router.refresh();
    },
    [form, original, lead.id, router, toast]
  );

  function setField<K extends keyof typeof form>(k: K, v: (typeof form)[K], immediate = false) {
    setForm((f) => ({ ...f, [k]: v }));
    if (immediate) {
      clearTimeout(saveRef.current);
      save({ [k]: v } as Partial<typeof form>);
    }
  }

  function scheduleAutosave() {
    clearTimeout(saveRef.current);
    saveRef.current = setTimeout(() => save(), 1200);
  }

  // Ctrl+S / Alt+S + pager shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey || e.altKey) && (e.key === "s" || e.key === "S")) {
        e.preventDefault();
        save();
      }
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable;
      if (e.altKey && e.key === "k" && neighbors.prevId) router.push(`/crm/leads/${neighbors.prevId}?${queryString}`);
      if (e.altKey && e.key === "j" && neighbors.nextId) router.push(`/crm/leads/${neighbors.nextId}?${queryString}`);
      void typing;
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, neighbors, queryString, router]);

  const upcomingMeetings = lead.meetings.filter((m) => m.status === "PLANNED");
  const nextActivity = lead.activities.find((a) => !a.doneAt);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* breadcrumb + pager */}
      <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-2">
        <Link href={`/crm/pipeline?${queryString}`} className="o-btn o-btn-ghost">← Pipeline</Link>
        <span className="text-md text-gray-400">/</span>
        <span className="truncate text-md font-medium text-gray-700">{lead.institutionName}</span>

        {/* save indicator */}
        <div className="ml-3 flex items-center gap-1 text-sm">
          {saving ? (
            <span className="flex items-center gap-1 text-gray-400"><Cloud size={15} className="animate-pulse" /> Saving…</span>
          ) : dirty ? (
            <span className="flex items-center gap-2">
              <button className="o-btn o-btn-primary py-1" onClick={() => save()}>Save</button>
              <button className="o-btn o-btn-ghost py-1" onClick={() => setForm(original)}>Discard</button>
            </span>
          ) : (
            <span className="flex items-center gap-1 text-gray-400"><Check size={14} /> Saved</span>
          )}
        </div>

        <div className="ml-auto flex items-center gap-1 text-sm text-gray-500">
          {neighbors.index >= 0 && <span>{neighbors.index + 1} / {neighbors.total}</span>}
          <Link
            href={neighbors.prevId ? `/crm/leads/${neighbors.prevId}?${queryString}` : "#"}
            className={cn("rounded p-1 hover:bg-gray-100", !neighbors.prevId && "pointer-events-none opacity-30")}
          >
            <ChevronLeft size={16} />
          </Link>
          <Link
            href={neighbors.nextId ? `/crm/leads/${neighbors.nextId}?${queryString}` : "#"}
            className={cn("rounded p-1 hover:bg-gray-100", !neighbors.nextId && "pointer-events-none opacity-30")}
          >
            <ChevronRight size={16} />
          </Link>
        </div>
      </div>

      {/* action buttons + status bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 bg-white px-3 py-2">
        <button className="o-btn o-btn-secondary" onClick={() => setCallOpen(true)}><Phone size={14} /> Log Call</button>
        <button className="o-btn o-btn-secondary" onClick={() => setMeetOpen(true)}><CalendarPlus size={14} /> Schedule Meeting</button>
        <button className="o-btn o-btn-secondary" onClick={() => setEmailOpen(true)}><Mail size={14} /> Send Email</button>
        <button
          className="o-btn o-btn-success"
          onClick={async (e) => {
            const origin = originOf(e.currentTarget);
            await markLeadWon(lead.id);
            fx.won(origin);
            toast({ title: "🎉 Marked Won" });
            router.refresh();
          }}
        >
          <Trophy size={14} /> Mark Won
        </button>
        <button className="o-btn o-btn-secondary" onClick={() => setLostOpen(true)}><ThumbsDown size={14} /> Mark Lost</button>
        {isAdmin && (
          <button className="o-btn o-btn-secondary" onClick={() => setTransferOpen(true)}><ArrowRightLeft size={14} /> Transfer</button>
        )}
        <button
          className="o-btn o-btn-secondary text-o-danger"
          onClick={async () => {
            if (!confirm("Permanently delete this lead? This also removes its calls, meetings, activities and chatter. This cannot be undone.")) return;
            const res = await deleteLead(lead.id);
            if (!res.ok) {
              toast({ kind: "danger", title: "Delete failed", message: res.error });
              return;
            }
            toast({ title: "Lead deleted" });
            router.push(`/crm/pipeline?${queryString}`);
          }}
        >
          <Trash2 size={14} /> Delete
        </button>

        <div className="ml-auto">
          <StatusBar
            stages={meta.stages}
            currentStageId={form.stageId}
            onPick={(id) => setField("stageId", id, true)}
          />
        </div>
      </div>

      {/* body: sheet + chatter */}
      <div className="flex min-h-0 flex-1 overflow-auto bg-gray-100">
        <div className="flex min-h-0 flex-1 flex-col xl:flex-row">
          {/* sheet */}
          <div className="flex-1 overflow-auto p-4">
            <div className="mx-auto max-w-[1140px]">
              {/* smart buttons */}
              <div className="mb-2 flex justify-end gap-2">
                <SmartButton icon={<CalendarPlus size={14} />} label="Meetings" count={detail.counts.meetingCount} tone="o-card-purple" />
                <SmartButton icon={<Mail size={14} />} label="Emails" count={detail.counts.emailCount} tone="o-card-pink" />
                <SmartButton icon={<Phone size={14} />} label="Calls" count={detail.counts.callCount} tone="o-card-blue" />
              </div>

              <div className="o-card p-5">
                {lead.wonAt && (
                  <div className="mb-3 inline-block rounded px-3 py-1 text-md font-semibold text-white" style={{ background: "var(--o-success)" }}>
                    WON
                  </div>
                )}
                {lead.lostAt && (
                  <div className="mb-3 inline-block rounded px-3 py-1 text-md font-semibold text-white" style={{ background: "var(--o-danger)" }}>
                    LOST — {lead.lostReason}
                  </div>
                )}

                {/* title + priority */}
                <div className="flex items-start gap-3">
                  <input
                    className="o-field flex-1 text-2xl font-semibold"
                    value={form.name}
                    onChange={(e) => setField("name", e.target.value)}
                    onBlur={scheduleAutosave}
                    placeholder="Opportunity title"
                  />
                  <div className="pt-2">
                    <PriorityStars value={form.priority} size={18} onChange={(v) => setField("priority", v, true)} />
                  </div>
                </div>

                {/* field grid */}
                <div className="mt-4 grid grid-cols-1 gap-x-10 gap-y-3 md:grid-cols-2">
                  {/* left */}
                  <div className="flex flex-col gap-2.5">
                    <Row label="Institution">
                      <input className="o-field" value={form.institutionName} onChange={(e) => setField("institutionName", e.target.value)} onBlur={scheduleAutosave} />
                    </Row>
                    <Row label="Institution Type">
                      <select className="o-field" value={form.institutionType} onChange={(e) => setField("institutionType", e.target.value, true)}>
                        {INSTITUTION_TYPES.map((t) => <option key={t} value={t}>{t[0] + t.slice(1).toLowerCase()}</option>)}
                      </select>
                    </Row>
                    <Row label="Categories">
                      <TagEditor leadId={lead.id} value={lead.tags} allTags={meta.tags} />
                    </Row>
                    <Row label="Contact">
                      <input className="o-field" value={form.contactName} onChange={(e) => setField("contactName", e.target.value)} onBlur={scheduleAutosave} />
                    </Row>
                    <Row label="Designation">
                      <input className="o-field" value={form.designation} onChange={(e) => setField("designation", e.target.value)} onBlur={scheduleAutosave} />
                    </Row>
                    <Row label="Email">
                      <div className="flex items-center gap-1">
                        {form.email && <a href={`mailto:${form.email}`} className="text-brand-secondary"><Mail size={13} /></a>}
                        <input className="o-field" value={form.email} onChange={(e) => setField("email", e.target.value)} onBlur={scheduleAutosave} />
                      </div>
                    </Row>
                    <Row label="Phone">
                      <div className="flex items-center gap-1">
                        {form.phone && <a href={`tel:${form.phone}`} className="text-brand-secondary"><Phone size={13} /></a>}
                        <input className="o-field" value={form.phone} onChange={(e) => setField("phone", e.target.value)} onBlur={scheduleAutosave} />
                      </div>
                    </Row>
                    <Row label="Mobile">
                      <div className="flex items-center gap-1">
                        {form.mobile && <a href={`tel:${form.mobile}`} className="text-brand-secondary"><Smartphone size={13} /></a>}
                        <input className="o-field" value={form.mobile} onChange={(e) => setField("mobile", e.target.value)} onBlur={scheduleAutosave} />
                      </div>
                    </Row>
                    <Row label="Website">
                      <div className="flex items-center gap-1">
                        {form.website && <a href={form.website} target="_blank" rel="noreferrer" className="text-brand-secondary"><Globe size={13} /></a>}
                        <input className="o-field" value={form.website} onChange={(e) => setField("website", e.target.value)} onBlur={scheduleAutosave} />
                      </div>
                    </Row>
                  </div>

                  {/* right */}
                  <div className="flex flex-col gap-2.5">
                    <Row label="Salesperson">
                      <div className="flex items-center gap-2">
                        {lead.salesperson && <Avatar name={lead.salesperson.name} email={lead.salesperson.email} image={lead.salesperson.image} color={lead.salesperson.color} size={22} />}
                        {isAdmin ? (
                          <select className="o-field" value={form.salespersonId} onChange={(e) => setField("salespersonId", e.target.value, true)}>
                            <option value="">(unassigned)</option>
                            {meta.salespeople.map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
                          </select>
                        ) : (
                          <span
                            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded border border-gray-200 bg-gray-50 px-2 py-1 text-sm text-gray-600"
                            title="Only Managers or above can assign or reassign leads"
                          >
                            {lead.salesperson?.name || lead.salesperson?.email || "(unassigned)"}
                            <Lock size={12} className="text-gray-400" />
                          </span>
                        )}
                      </div>
                    </Row>
                    <Row label="Expected Revenue">
                      <input type="number" className="o-field" value={form.expectedRevenue} onChange={(e) => setField("expectedRevenue", e.target.value)} onBlur={scheduleAutosave} />
                    </Row>
                    <Row label="Probability (%)">
                      <input type="number" className="o-field" value={form.probability} onChange={(e) => setField("probability", e.target.value)} onBlur={scheduleAutosave} />
                    </Row>
                    <Row label="Source">
                      <input className="o-field" list="sources" value={form.source} onChange={(e) => setField("source", e.target.value)} onBlur={scheduleAutosave} />
                      <datalist id="sources">{SOURCES.map((s) => <option key={s} value={s} />)}</datalist>
                    </Row>
                    <Row label="Called On">
                      <span className="px-1 text-base text-gray-700">{lead.calledOn ? formatIST(lead.calledOn) : "—"}</span>
                    </Row>
                    <Row label="Called By">
                      <span className="px-1 text-base text-gray-700">{lead.calledBy?.name || lead.calledBy?.email || "—"}</span>
                    </Row>
                    <Row label="Meeting On">
                      <span className="px-1 text-base text-gray-700">{lead.meetingOn ? formatIST(lead.meetingOn) : "—"}</span>
                    </Row>
                    <Row label="Next Activity">
                      <span className="px-1 text-base text-gray-700">
                        {nextActivity ? `${nextActivity.summary} · ${formatIST(nextActivity.dueDate, "dd MMM")}` : "—"}
                      </span>
                    </Row>
                  </div>
                </div>

                {/* notebook */}
                <Notebook
                  lead={lead}
                  description={form.description}
                  onDescriptionChange={(html) => { setField("description", html); scheduleAutosave(); }}
                />
              </div>

              {/* salesperson checklist */}
              <div className="mt-3">
                <ChecklistPanel
                  leadId={lead.id}
                  initialItems={lead.checklistItems ?? []}
                  currentUserId={meId}
                  leadOwnerId={lead.salespersonId}
                  initialApproved={lead.checklistApproved}
                  initialApprovedAt={lead.checklistApprovedAt}
                />
              </div>

              {/* meetings */}
              {upcomingMeetings.length > 0 && (
                <div className="mt-3 o-card p-4">
                  <div className="mb-2 text-md font-semibold text-gray-700">Upcoming meetings</div>
                  <div className="flex flex-col gap-2">
                    {upcomingMeetings.map((m) => (
                      <div key={m.id} className="flex items-center gap-3 rounded-o border border-gray-200 p-2">
                        <CalendarPlus size={16} className="text-brand" />
                        <div className="min-w-0 flex-1">
                          <div className="text-base font-medium text-gray-800">{m.title}</div>
                          <div className="text-sm text-gray-500">{formatIST(m.start)} – {formatIST(m.end, "HH:mm")} IST · {m.attendees.length} attendee(s)</div>
                        </div>
                        {m.meetLink && (
                          <a href={m.meetLink} target="_blank" rel="noreferrer" className="o-btn o-btn-primary py-1">
                            <Video size={14} /> Join Google Meet
                          </a>
                        )}
                        <button
                          className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-o-danger"
                          title="Cancel meeting"
                          onClick={async () => {
                            if (!confirm("Cancel this meeting?")) return;
                            await cancelMeetingAction(m.id);
                            router.refresh();
                          }}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* chatter */}
          <div className="w-full border-t border-gray-200 bg-white p-4 xl:w-[460px] xl:border-l xl:border-t-0">
            <Chatter detail={detail} meId={meId} onSendEmail={() => setEmailOpen(true)} onScheduleActivity={() => setActOpen(true)} />
          </div>
        </div>
      </div>

      {/* dialogs */}
      <LogCallDialog leadId={lead.id} open={callOpen} onOpenChange={setCallOpen} />
      <ScheduleMeetingDialog
        leadId={lead.id}
        institutionName={lead.institutionName}
        defaultAttendees={[lead.email, lead.salesperson?.email].filter(Boolean) as string[]}
        open={meetOpen}
        onOpenChange={setMeetOpen}
      />
      <ScheduleActivityDialog leadId={lead.id} salespeople={meta.salespeople} defaultAssignee={form.salespersonId} open={actOpen} onOpenChange={setActOpen} />
      <SendEmailDialog
        leadId={lead.id}
        lead={{ name: lead.name, email: lead.email, contactName: lead.contactName, institutionName: lead.institutionName }}
        templates={meta.templates}
        open={emailOpen}
        onOpenChange={setEmailOpen}
      />
      <LostReasonDialog leadId={lostOpen ? lead.id : null} open={lostOpen} onOpenChange={setLostOpen} />
      {isAdmin && (
        <TransferLeadDialog
          leadId={lead.id}
          currentOwnerId={lead.salespersonId}
          salespeople={meta.salespeople}
          open={transferOpen}
          onOpenChange={setTransferOpen}
        />
      )}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[130px_1fr] items-center gap-2">
      <span className="text-sm font-medium text-gray-500">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function SmartButton({ icon, label, count, tone }: { icon: React.ReactNode; label: string; count: number; tone: string }) {
  return (
    <div className={cn("o-card flex items-center gap-2 px-3 py-1.5 transition-transform hover:-translate-y-0.5", tone)}>
      <span className="text-brand">{icon}</span>
      <span className="font-display text-lg font-extrabold text-gray-800">{count}</span>
      <span className="text-sm font-semibold text-gray-600">{label}</span>
    </div>
  );
}

function Notebook({
  lead,
  description,
  onDescriptionChange,
}: {
  lead: LeadDetail["lead"];
  description: string;
  onDescriptionChange: (html: string) => void;
}) {
  const [tab, setTab] = useState<"address" | "notes" | "calls" | "extra">("address");
  const tabs = [
    ["address", "Address"],
    ["notes", "Internal Notes"],
    ["calls", "Call History"],
    ["extra", "Extra Info"],
  ] as const;

  return (
    <div className="mt-5">
      <div className="flex gap-1 border-b border-gray-200">
        {tabs.map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cn(
              "px-3 py-2 text-md font-medium",
              tab === k ? "border-b-2 text-brand-secondary" : "text-gray-500 hover:text-gray-700"
            )}
            style={tab === k ? { borderColor: "var(--o-brand-secondary)" } : {}}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="py-3">
        {tab === "address" && <AddressTab lead={lead} />}
        {tab === "notes" && <RichText value={description} onChange={onDescriptionChange} placeholder="Internal notes…" minHeight={140} />}
        {tab === "calls" && <CallHistory lead={lead} />}
        {tab === "extra" && <ExtraInfo lead={lead} />}
      </div>
    </div>
  );
}

function AddressTab({ lead }: { lead: LeadDetail["lead"] }) {
  const parts = [lead.street, lead.area, lead.city, lead.state, lead.pincode, lead.country].filter(Boolean);
  return (
    <div className="grid grid-cols-2 gap-x-10 gap-y-2 text-base">
      <Field label="Street" value={lead.street} />
      <Field label="Area" value={lead.area} />
      <Field label="City" value={lead.city} />
      <Field label="State" value={lead.state} />
      <Field label="Pincode" value={lead.pincode} />
      <Field label="Country" value={lead.country} />
      {parts.length > 0 && <div className="col-span-2 text-sm text-gray-400">{parts.join(", ")}</div>}
    </div>
  );
}

function CallHistory({ lead }: { lead: LeadDetail["lead"] }) {
  if (lead.callLogs.length === 0) return <div className="text-sm text-gray-400">No calls logged yet.</div>;
  return (
    <table className="w-full text-base">
      <thead className="text-left text-sm text-gray-500">
        <tr>
          <th className="py-1">When (IST)</th><th>By</th><th>Duration</th><th>Outcome</th><th>Summary</th>
        </tr>
      </thead>
      <tbody>
        {lead.callLogs.map((c) => (
          <tr key={c.id} className="border-t border-gray-100">
            <td className="py-1.5">{formatIST(c.calledAt)}</td>
            <td>{c.calledBy?.name || c.calledBy?.email || "—"}</td>
            <td>{c.durationMin} min</td>
            <td><span className="o-chip">{c.outcome.replace("_", " ")}</span></td>
            <td className="text-gray-600">{c.summary}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ExtraInfo({ lead }: { lead: LeadDetail["lead"] }) {
  return (
    <div className="grid grid-cols-2 gap-x-10 gap-y-2 text-base">
      <Field label="Source" value={lead.source} />
      <Field label="Probability" value={`${lead.probability}%`} />
      <Field label="Created" value={formatIST(lead.createdAt)} />
      <Field label="Won at" value={lead.wonAt ? formatIST(lead.wonAt) : "—"} />
      <Field label="Lost at" value={lead.lostAt ? formatIST(lead.lostAt) : "—"} />
      <Field label="Active" value={lead.active ? "Yes" : "Archived"} />
    </div>
  );
}

function Field({ label, value }: { label: string; value?: string | null }) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-2">
      <span className="text-sm font-medium text-gray-500">{label}</span>
      <span className="text-gray-700">{value || "—"}</span>
    </div>
  );
}

function extractForm(lead: LeadDetail["lead"]) {
  return {
    name: lead.name ?? "",
    institutionName: lead.institutionName ?? "",
    institutionType: lead.institutionType as string,
    contactName: lead.contactName ?? "",
    designation: lead.designation ?? "",
    email: lead.email ?? "",
    phone: lead.phone ?? "",
    mobile: lead.mobile ?? "",
    website: lead.website ?? "",
    salespersonId: lead.salespersonId ?? "",
    expectedRevenue: String(Number(lead.expectedRevenue)),
    probability: String(lead.probability),
    source: lead.source ?? "",
    stageId: lead.stageId,
    priority: lead.priority,
    description: lead.description ?? "",
  };
}
