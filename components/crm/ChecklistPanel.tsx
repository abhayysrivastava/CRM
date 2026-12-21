"use client";

import { useEffect, useState } from "react";
import { CheckSquare, Lock, Plus, Square, Trash2 } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import type { ChecklistItemDTO } from "@/lib/services/checklist";

export type ChecklistItemView = Omit<ChecklistItemDTO, "completedAt"> & {
  completedAt: string | Date | null;
};

type Props = {
  leadId: string;
  initialItems: ChecklistItemView[];
  canEdit: boolean;
  compact?: boolean;
  onChanged?: (items: ChecklistItemView[]) => void;
};

export function ChecklistPanel({ leadId, initialItems, canEdit, compact = false, onChanged }: Props) {
  const { toast } = useToast();
  const [items, setItems] = useState<ChecklistItemView[]>(initialItems);
  const [newTitle, setNewTitle] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  const doneCount = items.filter((i) => i.completed).length;
  const totalCount = items.length;
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  async function toggle(item: ChecklistItemView) {
    if (!canEdit || busyId === item.id) return;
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
      onChanged?.(data.items);
    } catch {
      setItems(prev);
      toast({ kind: "danger", title: "Network error while updating checklist" });
    } finally {
      setBusyId(null);
    }
  }

  async function addItem(e: React.FormEvent) {
    e.preventDefault();
    if (!canEdit || adding) return;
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
      onChanged?.(data.items);
    } catch {
      toast({ kind: "danger", title: "Network error while adding item" });
    } finally {
      setAdding(false);
    }
  }

  async function removeItem(item: ChecklistItemView) {
    if (!canEdit || busyId === item.id) return;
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
      onChanged?.(data.items);
    } catch {
      setItems(prev);
      toast({ kind: "danger", title: "Network error while removing item" });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={compact ? "space-y-2.5" : "o-card p-4 space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CheckSquare size={15} className="text-brand" />
          <h3 className="text-[12px] font-bold uppercase tracking-wider text-slate-600">
            Salesperson Checklist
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
        </div>

        {!canEdit && (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800"
            title="Only Managers or above can edit checklist items"
          >
            <Lock size={11} />
            Read-only (Manager+)
          </span>
        )}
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
          No checklist items yet.
        </div>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((item) => {
            const disabled = !canEdit || busyId === item.id;
            return (
              <li key={item.id} className="group flex items-center justify-between gap-2 py-1.5">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => toggle(item)}
                  title={
                    canEdit
                      ? item.completed
                        ? "Mark incomplete"
                        : "Mark complete"
                      : "Only Managers or above can edit checklist items"
                  }
                  className={`flex flex-1 items-center gap-2 text-left text-[13px] transition ${
                    canEdit
                      ? "cursor-pointer hover:text-slate-900"
                      : "cursor-not-allowed opacity-80"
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
                  {!canEdit && <Lock size={11} className="shrink-0 text-slate-400" />}
                </button>

                {item.completed && item.completedBy && !compact && (
                  <span className="hidden text-[11px] text-slate-400 sm:inline">
                    {item.completedBy.name || item.completedBy.email}
                  </span>
                )}

                {canEdit && (
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => removeItem(item)}
                    title="Delete item"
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

      {canEdit && (
        <form onSubmit={addItem} className="flex items-center gap-1.5 pt-1">
          <input
            type="text"
            className="o-input flex-1 text-[12.5px]"
            placeholder="Add checklist step…"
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
      )}
    </div>
  );
}
