"use client";

import { useRouter } from "next/navigation";
import { Phone, CalendarClock } from "lucide-react";
import type { LeadCard } from "@/lib/leads/data";
import { PriorityStars, TagPill } from "@/components/crm/bits";
import { ActivityPopover } from "@/components/crm/ActivityPopover";
import { ChecklistPopover } from "@/components/crm/ChecklistPopover";
import { Avatar } from "@/components/ui/avatar";
import { ODOO_COLORS, formatINR } from "@/lib/utils";
import { formatIST } from "@/lib/ist";
import { setPriority } from "@/app/actions/leads";

export function KanbanCard({
  card,
  overlay,
  won,
  currentUserId = "",
}: {
  card: LeadCard;
  overlay?: boolean;
  won?: boolean;
  currentUserId?: string;
}) {
  const router = useRouter();

  return (
    <div
      onClick={() => !overlay && router.push(`/crm/leads/${card.id}`)}
      className="group relative cursor-pointer overflow-hidden rounded-2xl border-[1.5px] border-[#ebe6f8] bg-white shadow-card transition-all hover:-translate-y-0.5 hover:shadow-card-hover"
    >
      {card.color > 0 && (
        <span className="absolute left-0 top-0 h-full w-1" style={{ background: ODOO_COLORS[card.color] }} />
      )}
      {won && (
        <div
          className="absolute -right-8 top-3 z-10 rotate-45 px-8 py-0.5 text-[10px] font-bold text-white shadow"
          style={{ background: "var(--o-success)" }}
        >
          WON
        </div>
      )}
      <div className="p-2.5 pl-3">
        <div className="text-md font-semibold leading-tight text-gray-900">{card.institutionName || card.name}</div>
        {card.name && card.name !== card.institutionName && (
          <div className="mt-0.5 text-sm text-gray-500">{card.name}</div>
        )}

        {card.tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {card.tags.map((t) => (
              <TagPill key={t.id} name={t.name} color={t.color} />
            ))}
          </div>
        )}

        <div className="mt-2 flex items-center justify-between">
          <span className="text-md font-semibold text-gray-700">{formatINR(card.expectedRevenue)}</span>
          <PriorityStars
            value={card.priority}
            onChange={overlay ? undefined : (v) => setPriority(card.id, v).then(() => router.refresh())}
          />
        </div>

        {(card.calledOn || card.meetingOn) && (
          <div className="mt-1.5 space-y-0.5">
            {card.calledOn && (
              <div className="flex items-center gap-1 text-xs text-gray-400">
                <Phone size={11} /> {formatIST(card.calledOn, "dd MMM")}
              </div>
            )}
            {card.meetingOn && (
              <div className="flex items-center gap-1 text-xs text-gray-400">
                <CalendarClock size={11} /> {formatIST(card.meetingOn, "dd MMM, HH:mm")}
              </div>
            )}
          </div>
        )}

        <div className="mt-2 flex items-center justify-between">
          {!overlay ? (
            <div className="flex items-center gap-1.5">
              <ActivityPopover leadId={card.id} state={card.activityState} count={card.activityCount} />
              <ChecklistPopover
                leadId={card.id}
                total={card.checklistTotal}
                done={card.checklistDone}
                approved={card.checklistApproved}
                currentUserId={currentUserId}
                leadOwnerId={card.salesperson?.id ?? null}
              />
            </div>
          ) : (
            <span />
          )}
          {card.salesperson && (
            <Avatar
              name={card.salesperson.name}
              email={card.salesperson.email}
              image={card.salesperson.image}
              color={card.salesperson.color}
              size={22}
            />
          )}
        </div>
      </div>
    </div>
  );
}
