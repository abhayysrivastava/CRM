"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckSquare, Lock } from "lucide-react";
import { ChecklistPanel, type ChecklistItemView } from "@/components/crm/ChecklistPanel";

type Props = {
  leadId: string;
  total: number;
  done: number;
  canEdit: boolean;
};

export function ChecklistPopover({ leadId, total, done, canEdit }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<ChecklistItemView[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [counts, setCounts] = useState({ total, done });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setCounts({ total, done });
  }, [total, done]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  async function toggleOpen(e: React.MouseEvent) {
    e.stopPropagation();
    const next = !open;
    setOpen(next);
    if (next && items === null && !loading) {
      setLoading(true);
      try {
        const res = await fetch(`/api/leads/${leadId}/checklist`);
        if (res.ok) {
          const data = await res.json();
          setItems(data.items ?? []);
        }
      } finally {
        setLoading(false);
      }
    }
  }

  const allDone = counts.total > 0 && counts.done === counts.total;

  return (
    <div
      ref={ref}
      className="relative"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        onClick={toggleOpen}
        title={
          canEdit
            ? `Salesperson checklist (${counts.done}/${counts.total})`
            : `Salesperson checklist (${counts.done}/${counts.total}) — Read-only`
        }
        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition ${
          allDone
            ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
            : counts.total > 0
              ? "bg-slate-100 text-slate-600 hover:bg-slate-200"
              : "text-slate-400 hover:bg-slate-100"
        }`}
      >
        <CheckSquare size={12} />
        <span>
          {counts.done}/{counts.total}
        </span>
        {!canEdit && <Lock size={10} className="text-slate-400" />}
      </button>

      {open && (
        <div className="absolute bottom-7 left-0 z-50 w-72 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
          {loading ? (
            <div className="py-3 text-center text-[12px] text-slate-500">Loading checklist…</div>
          ) : (
            <ChecklistPanel
              leadId={leadId}
              initialItems={items ?? []}
              canEdit={canEdit}
              compact
              onChanged={(nextItems) => {
                setItems(nextItems);
                setCounts({
                  total: nextItems.length,
                  done: nextItems.filter((i) => i.completed).length,
                });
                router.refresh();
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
