"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CheckSquare, Lock, Plus, Square, Trash2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import type { ChecklistItemDTO, ChecklistUserRef } from "@/lib/services/checklist";

export type ChecklistItemView = Omit<ChecklistItemDTO, "completedAt" | "owner" | "ownerId"> & {
  ownerId?: string | null;
  owner?: ChecklistUserRef;
  completedAt: string | Date | null;
};

type Props = {
  leadId: string;
  initialItems: ChecklistItemView[];
  currentUserId: string;
  leadOwnerId: string | null;
  initialApproved?: boolean;
  initialApprovedAt?: string | Date | null;
  compact?: boolean;
  onChanged?: (items: ChecklistItemView[], approved?: boolean) => void;
};

export function ChecklistPanel({
  leadId,
  initialItems,
  currentUserId,
  leadOwnerId,
  initialApproved = false,
  compact = false,
  onChanged,
}: Props) {
  const { toast } = useToast();
  const [items, setItems] = useState<ChecklistItemView[]>(initialItems);
  const [approved, setApproved] = useState<boolean>(initialApproved);
  const [newTitle, setNewTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [approving, setApproving] = useState(false);

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  useEffect(() => {
    setApproved(initialApproved);
  }, [initialApproved]);

  const doneCount = items.filter((i) => i.completed).length;
  const totalCount = items.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const isAssignedSalesperson = Boolean(leadOwnerId && leadOwnerId === currentUserId);

  function ownsItem(item: ChecklistItemView): boolean {
    const effectiveOwner = item.ownerId ?? leadOwnerId ?? null;
    return Boolean(effectiveOwner && effectiveOwner === currentUserId);
  }

  async function toggle(item: ChecklistItemView) {
    if (!ownsItem(item) || busyId === item.id) return;
    const nextCompleted = !item.completed;
    const prev = items;
    const optimistic = items.map((i) => (i.id === item.id ? { ...i, completed: nextCompleted } : i));
    setItems(optimistic);
    setBusyId(item.id);

    try {
      const res = await fetch(`/api/leads/${leadId}/checklist`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: item.id, completed: nextCompleted }),
      });
      const data = await res.json();
      if (!res.ok) {
        setItems(prev);
        toast({ kind: "danger", title: data.error || "Permission denied" });
        return;
      }
      setItems(data.items);
      onChanged?.(data.items, approved);
    } catch {
      setItems(prev);
      toast({ kind: "danger", title: "Network error while updating checklist" });
    } finally {
      setBusyId(null);
    }
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (adding) return;
    const title = newTitle.trim();
    if (!title) return;
    setAdding(true);

    try {
      const res = await fetch(`/api/leads/${leadId}/checklist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ kind: "danger", title: data.error || "Unable to add checklist item" });
        return;
      }
      setItems(data.items);
      setNewTitle("");
      onChanged?.(data.items, approved);
    } catch {
      toast({ kind: "danger", title: "Network error while adding item" });
    } finally {
      setAdding(false);
    }
  }

  async function removeItem(item: ChecklistItemView) {
    if (!ownsItem(item) || busyId === item.id) return;
    const prev = items;
    setItems(items.filter((i) => i.id !== item.id));
    setBusyId(item.id);

    try {
      const res = await fetch(`/api/leads/${leadId}/checklist?itemId=${encodeURIComponent(item.id)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        setItems(prev);
        toast({ kind: "danger", title: data.error || "Unable to delete checklist item" });
        return;
      }
      setItems(data.items);
      onChanged?.(data.items, approved);
    } catch {
      setItems(prev);
      toast({ kind: "danger", title: "Network error while removing item" });
    } finally {
      setBusyId(null);
    }
  }

  async function toggleApproval(nextApproved: boolean) {
    if (!isAssignedSalesperson || approving) return;
    setApproving(true);
    try {
      const res = await fetch(`/api/leads/${leadId}/checklist/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approved: nextApproved }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ kind: "danger", title: data.error || "Only assigned salesperson can approve" });
        return;
      }
      const next = Boolean(data.approval?.approved);
      setApproved(next);
      toast({
        kind: "success",
        title: next ? "Checklist approved & finalized" : "Checklist reopened",
      });
      onChanged?.(items, next);
    } catch {
      toast({ kind: "danger", title: "Network error while updating approval" });
    } finally {
      setApproving(false);
    }
  }

  return (
    <div className={compact ? "space-y-2.5" : "o-card p-4 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CheckSquare size={15} className="text-brand" />
          <h3 className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
            Checklist
          </h3>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              totalCount > 0 && doneCount === totalCount
                ? "bg-emerald-50 text-emerald-700"
                : "bg-slate-100 text-slate-700"
            }`}
          >
            {doneCount}/{totalCount}
          </span>
          {approved && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
              <CheckCircle2 size={11} /> Approved
            </span>
          )}
        </div>

        <div>
          {isAssignedSalesperson ? (
            <button
              type="button"
              disabled={approving}
              onClick={() => toggleApproval(!approved)}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11.5px] font-semibold transition ${
                approved
                  ? "border border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                  : "bg-brand text-white hover:opacity-95"
              }`}
            >
              <CheckCircle2 size={12} />
              {approved ? "Approved (Reopen)" : "Approve Checklist"}
            </button>
          ) : (
            <button
              type="button"
              disabled
              title="Only the assigned salesperson can approve and finalize this checklist"
              className="inline-flex cursor-not-allowed items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11.5px] font-medium text-slate-500"
            >
              <Lock size={11} />
              {approved ? "Approved by Salesperson" : "Approve Checklist"}
            </button>
          )}
        </div>
      </div>

      {totalCount > 0 && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-full transition-all duration-200 ${
              doneCount === totalCount ? "bg-emerald-500" : "bg-brand"
            }`}
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {items.length === 0 ? (
        <div className="rounded border border-dashed border-slate-200 px-3 py-3 text-[12px] text-slate-500">
          No checklist items yet. Add your first step below.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((item) => {
            const canEditItem = ownsItem(item);
            const disabled = !canEditItem || busyId === item.id;
            const ownerLabel = item.owner?.name || item.owner?.email;
            return (
              <li key={item.id} className="group flex items-center justify-between gap-2 py-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(item)}
                  title={
                    canEditItem
                      ? item.completed
                        ? "Mark incomplete"
                        : "Mark complete"
                      : `Only ${ownerLabel || "the item owner"} can edit this item`
                  }
                  className={`flex flex-1 items-center gap-2 text-left text-[13px] transition ${
                    canEditItem
                      ? "cursor-pointer hover:text-slate-900"
                      : "cursor-not-allowed opacity-75"
                  }`}
                >
                  {item.completed ? (
                    <CheckSquare size={15} className="shrink-0 text-emerald-600" />
                  ) : (
                    <Square size={15} className="shrink-0 text-slate-400" />
                  )}
                  <span className={item.completed ? "text-slate-500 line-through" : "text-slate-800"}>
                    {item.title}
                  </span>
                  {!canEditItem && <Lock size={11} className="shrink-0 text-slate-400" />}
                </button>

                {ownerLabel && !compact && !canEditItem && (
                  <span className="hidden text-[11px] text-slate-400 sm:inline">{ownerLabel}</span>
                )}

                {canEditItem && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => removeItem(item)}
                    title="Delete your item"
                    className="rounded p-1 text-slate-400 opacity-0 transition hover:bg-red-50 hover:text-red-600 group-hover:opacity-100"
                  >
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={addItem} className="flex items-center gap-1.5 pt-1">
        <input
          type="text"
          className="o-input flex-1 text-[12.5px]"
          placeholder="Add your checklist step…"
          value={newTitle}
          onChange={(e) => setNewTitle(e.target.value)}
        />
        <button
          type="submit"
          disabled={adding || !newTitle.trim()}
          className="o-btn o-btn-secondary px-2.5 py-1 text-[12px]"
        >
          <Plus size={13} />
          Add
        </button>
      </form>
    </div>
  );
}
