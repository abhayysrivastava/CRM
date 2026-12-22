"use client";

import { useState, useTransition, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  DndContext, DragOverlay, PointerSensor, useSensor, useSensors,
  useDraggable, useDroppable, type DragStartEvent, type DragEndEvent,
} from "@dnd-kit/core";
import { Plus, MoreVertical, ChevronRight, Trash2, Check, X } from "lucide-react";
import type { PipelineColumn, LeadCard } from "@/lib/leads/data";
import { KanbanCard } from "./KanbanCard";
import { QuickCreate } from "./QuickCreate";
import { ActivityProgressBar } from "@/components/crm/bits";
import { LostReasonDialog } from "@/components/crm/LostReasonDialog";
import { usePipelineFilters } from "@/components/crm/PipelineFilterContext";
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { formatINRCompact, cn } from "@/lib/utils";
import { changeStage, markLeadWon, deleteLeads } from "@/app/actions/leads";
import { updateStage, deleteStage, createStage } from "@/app/actions/settings";
import { useToast } from "@/components/ui/toast";
import { fx } from "@/lib/fx";

export function KanbanBoard({
  columns: initial,
  salespeople,
  isAdmin,
  currentUserId = "",
  pipelineId,
}: {
  columns: PipelineColumn[];
  salespeople: { id: string; name: string | null; email: string }[];
  isAdmin: boolean;
  currentUserId?: string;
  pipelineId: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [, startTx] = useTransition();
  const [columns, setColumns] = useState(initial);
  const [activeCard, setActiveCard] = useState<LeadCard | null>(null);
  const [quickOpen, setQuickOpen] = useState<string | null>(null);
  const [wonCardId, setWonCardId] = useState<string | null>(null);
  const [lostLeadId, setLostLeadId] = useState<string | null>(null);
  const { salespersonId, checklist } = usePipelineFilters();

  // resync with fresh server data when not mid-drag
  useEffect(() => {
    if (!activeCard) setColumns(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial]);

  const visibleColumns = useMemo(() => {
    if (!salespersonId && !checklist) return columns;
    return columns.map((col) => {
      const leads = col.leads.filter((card) => {
        if (salespersonId === "__unassigned__") {
          if (card.salesperson !== null) return false;
        } else if (salespersonId) {
          if (card.salesperson?.id !== salespersonId) return false;
        }
        if (checklist === "complete") {
          if (!(card.checklistTotal > 0 && card.checklistDone === card.checklistTotal)) return false;
        } else if (checklist === "incomplete") {
          if (!(card.checklistTotal > 0 && card.checklistDone < card.checklistTotal)) return false;
        } else if (checklist === "none") {
          if (card.checklistTotal !== 0) return false;
        }
        return true;
      });
      const progress = { planned: 0, today: 0, overdue: 0, none: 0 };
      let totalRevenue = 0;
      for (const l of leads) {
        totalRevenue += l.expectedRevenue;
        progress[l.activityState]++;
      }
      return { ...col, leads, count: leads.length, totalRevenue, progress };
    });
  }, [columns, salespersonId, checklist]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  function findCard(id: string): { card: LeadCard; colIdx: number } | null {
    for (let i = 0; i < columns.length; i++) {
      const c = columns[i].leads.find((l) => l.id === id);
      if (c) return { card: c, colIdx: i };
    }
    return null;
  }

  function onDragStart(e: DragStartEvent) {
    const found = findCard(String(e.active.id));
    setActiveCard(found?.card ?? null);
  }

  function onDragEnd(e: DragEndEvent) {
    const card = activeCard;
    setActiveCard(null);
    if (!card || !e.over) return;
    const targetStageId = String(e.over.id).replace("col-", "");
    if (targetStageId === card.stageId) return;

    const targetCol = columns.find((c) => c.stage.id === targetStageId);
    if (!targetCol) return;

    fx.drop(); // satisfying drop cue on every successful move

    // where the card landed — so the Won confetti bursts right there
    const ar = e.active.rect.current.translated;
    const origin = ar ? { x: ar.left + ar.width / 2, y: ar.top + ar.height / 2 } : undefined;

    const prev = columns;
    // optimistic move — update leads, count, totalRevenue and activity progress immediately
    setColumns((cols) =>
      cols.map((c) => {
        if (c.stage.id === card.stageId) {
          return {
            ...c,
            leads: c.leads.filter((l) => l.id !== card.id),
            count: Math.max(0, c.count - 1),
            totalRevenue: Math.max(0, c.totalRevenue - card.expectedRevenue),
            progress: { ...c.progress, [card.activityState]: Math.max(0, c.progress[card.activityState] - 1) },
          };
        }
        if (c.stage.id === targetStageId) {
          return {
            ...c,
            leads: [{ ...card, stageId: targetStageId }, ...c.leads],
            count: c.count + 1,
            totalRevenue: c.totalRevenue + card.expectedRevenue,
            progress: { ...c.progress, [card.activityState]: c.progress[card.activityState] + 1 },
          };
        }
        return c;
      })
    );

    if (targetCol.stage.name.toLowerCase() === "lost") {
      setLostLeadId(card.id);
      return; // mark lost handles stage + refresh; revert if cancelled handled onOpenChange
    }

    startTx(async () => {
      const res = targetCol.stage.isWon
        ? await markLeadWon(card.id)
        : await changeStage(card.id, targetStageId);
      if (!res.ok) {
        setColumns(prev);
        toast({ kind: "danger", title: "Move failed", message: res.error });
        return;
      }
      if (targetCol.stage.isWon) {
        fx.won(origin); // fanfare + confetti at the drop point
        setWonCardId(card.id);
        setTimeout(() => setWonCardId(null), 2600);
        router.refresh();
      }
    });
  }

  return (
    <>
      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <div className="flex h-full gap-2 overflow-x-auto px-3 py-3">
          {visibleColumns.map((col) => (
            <Column
              key={col.stage.id}
              col={col}
              isAdmin={isAdmin}
              quickOpen={quickOpen === col.stage.id}
              onQuickToggle={() => setQuickOpen((q) => (q === col.stage.id ? null : col.stage.id))}
              salespeople={salespeople}
              currentUserId={currentUserId}
              wonCardId={wonCardId}
            />
          ))}
          {isAdmin && <AddStageColumn pipelineId={pipelineId} />}
        </div>

        <DragOverlay>
          {activeCard ? (
            <div className="w-72 rotate-1 opacity-90">
              <KanbanCard card={activeCard} overlay />
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      <LostReasonDialog
        leadId={lostLeadId}
        open={!!lostLeadId}
        onOpenChange={(o) => {
          if (!o) {
            setLostLeadId(null);
            router.refresh(); // resync (revert optimistic if cancelled)
          }
        }}
        onDone={() => setLostLeadId(null)}
      />
    </>
  );
}

function Column({
  col,
  isAdmin,
  currentUserId,
  quickOpen,
  onQuickToggle,
  salespeople,
  wonCardId,
}: {
  col: PipelineColumn;
  isAdmin: boolean;
  currentUserId: string;
  quickOpen: boolean;
  onQuickToggle: () => void;
  salespeople: { id: string; name: string | null; email: string }[];
  wonCardId: string | null;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col-${col.stage.id}` });
  const router = useRouter();
  const { toast } = useToast();
  const [folded, setFolded] = useState(col.stage.isFolded);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [deleting, startDelete] = useTransition();

  const allSelected = col.leads.length > 0 && selected.size === col.leads.length;

  function toggleSel(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }
  function exitSelect() {
    setSelecting(false);
    setSelected(new Set());
  }
  function deleteSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (
      !confirm(
        `Permanently delete ${ids.length} ${ids.length === 1 ? "lead" : "leads"}? This also removes their calls, meetings, activities and chatter. This cannot be undone.`
      )
    )
      return;
    startDelete(async () => {
      const res = await deleteLeads(ids);
      if (!res.ok) {
        toast({ kind: "danger", title: "Delete failed", message: res.error });
        return;
      }
      const { deleted, blocked } = res.data ?? { deleted: 0, blocked: 0 };
      toast({
        title: `Deleted ${deleted} ${deleted === 1 ? "lead" : "leads"}`,
        message: blocked > 0 ? `${blocked} skipped — not yours to delete.` : undefined,
      });
      exitSelect();
      router.refresh();
    });
  }

  if (folded) {
    return (
      <div
        ref={setNodeRef}
        onClick={() => setFolded(false)}
        className={cn(
          "flex w-10 shrink-0 cursor-pointer flex-col items-center gap-2 rounded-o bg-gray-200/60 py-3",
          isOver && "ring-2 ring-brand-secondary"
        )}
        title={`${col.stage.name} — click to expand`}
      >
        <span className="text-xs font-semibold text-gray-600">{col.count}</span>
        <span className="mt-2 whitespace-nowrap text-sm font-medium text-gray-600" style={{ writingMode: "vertical-rl" }}>
          {col.stage.name}
        </span>
      </div>
    );
  }

  return (
    <div ref={setNodeRef} className={cn("flex w-72 shrink-0 flex-col rounded-o", isOver && "bg-brand-secondary/5 ring-2 ring-brand-secondary/40")}>
      <div className="flex items-center gap-1 px-1 pb-2" title={col.stage.requirements || undefined}>
        <button onClick={onQuickToggle} className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700">
          <Plus size={15} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-display truncate text-md font-extrabold text-gray-800">{col.stage.name}</span>
            <span className="rounded-full bg-brand/15 px-2 text-xs font-bold text-brand">{col.count}</span>
          </div>
          <div className="text-xs font-bold text-gray-500">{formatINRCompact(col.totalRevenue)}</div>
        </div>
        <Menu>
          <MenuTrigger className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700">
            <MoreVertical size={15} />
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem onSelect={() => setFolded(true)}>Fold</MenuItem>
            <MenuSeparator />
            <MenuItem
              className="text-o-danger"
              onSelect={() => {
                setFolded(false);
                setSelected(new Set());
                setSelecting(true);
              }}
            >
              <Trash2 size={14} /> Delete leads…
            </MenuItem>
            {isAdmin && (
              <>
                <MenuItem
                  onSelect={async () => {
                    const name = prompt("Rename stage", col.stage.name);
                    if (name && name !== col.stage.name) {
                      await updateStage(col.stage.id, { name });
                      router.refresh();
                    }
                  }}
                >
                  Edit
                </MenuItem>
                <MenuItem
                  onSelect={async () => {
                    if (!confirm(`Delete stage "${col.stage.name}"?`)) return;
                    const res = await deleteStage(col.stage.id);
                    if (!res.ok) toast({ kind: "danger", title: "Cannot delete", message: res.error });
                    else router.refresh();
                  }}
                >
                  Delete
                </MenuItem>
              </>
            )}
          </MenuContent>
        </Menu>
      </div>

      <div className="px-1 pb-2">
        <ActivityProgressBar progress={col.progress} />
      </div>

      {selecting && (
        <div className="mx-1 mb-1.5 flex items-center gap-2 rounded-o border border-[#f1d4d4] bg-red-50 px-2 py-1.5">
          <span className="text-sm font-semibold text-gray-700">{selected.size} selected</span>
          <button
            className="text-xs font-semibold text-brand hover:underline"
            onClick={() => setSelected(allSelected ? new Set() : new Set(col.leads.map((l) => l.id)))}
          >
            {allSelected ? "Clear" : "Select all"}
          </button>
          <div className="ml-auto flex items-center gap-1">
            <button
              className="o-btn o-btn-danger px-2 py-1"
              disabled={deleting || selected.size === 0}
              onClick={deleteSelected}
            >
              <Trash2 size={13} /> Delete
            </button>
            <button
              className="rounded p-1 text-gray-500 hover:bg-gray-200"
              title="Cancel"
              onClick={exitSelect}
            >
              <X size={15} />
            </button>
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-1 pb-4">
        {quickOpen && <QuickCreate stageId={col.stage.id} salespeople={salespeople} onClose={onQuickToggle} />}
        {col.leads.map((card) =>
          selecting ? (
            <SelectableCard
              key={card.id}
              card={card}
              selected={selected.has(card.id)}
              onToggle={() => toggleSel(card.id)}
            />
          ) : (
            <DraggableCard key={card.id} card={card} won={wonCardId === card.id} currentUserId={currentUserId} />
          )
        )}
        {col.leads.length === 0 && !quickOpen && (
          <div className="rounded-o border border-dashed border-gray-300 py-6 text-center text-sm text-gray-400">
            No leads
          </div>
        )}
      </div>
    </div>
  );
}

function SelectableCard({
  card,
  selected,
  onToggle,
}: {
  card: LeadCard;
  selected: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="relative cursor-pointer" onClick={onToggle}>
      <span
        className={cn(
          "absolute right-2 top-2 z-20 flex h-5 w-5 items-center justify-center rounded border",
          selected ? "border-brand bg-brand text-white" : "border-gray-300 bg-white text-transparent"
        )}
      >
        <Check size={13} />
      </span>
      <div className={cn("pointer-events-none rounded-2xl", selected && "ring-2 ring-brand")}>
        <KanbanCard card={card} />
      </div>
    </div>
  );
}

function DraggableCard({ card, won, currentUserId }: { card: LeadCard; won: boolean; currentUserId: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id: card.id });
  return (
    <div ref={setNodeRef} {...attributes} {...listeners} className={cn(isDragging && "opacity-30")}>
      <KanbanCard card={card} won={won} currentUserId={currentUserId} />
    </div>
  );
}

function AddStageColumn({ pipelineId }: { pipelineId: string }) {
  const router = useRouter();
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  return (
    <div className="w-60 shrink-0">
      {adding ? (
        <div className="o-card p-2">
          <input autoFocus className="o-input" placeholder="Stage name" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="mt-2 flex gap-1">
            <button
              className="o-btn o-btn-primary"
              onClick={async () => {
                if (name.trim()) {
                  const res = await createStage(pipelineId, name.trim());
                  if (!res.ok) {
                    toast({ kind: "danger", title: "Could not add stage", message: res.error });
                    return;
                  }
                  setName("");
                  setAdding(false);
                  router.refresh();
                }
              }}
            >
              Add
            </button>
            <button className="o-btn o-btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button onClick={() => setAdding(true)} className="flex w-full items-center gap-1 rounded-o px-3 py-2 text-md text-gray-500 hover:bg-gray-200">
          <Plus size={15} /> Stage <ChevronRight size={14} />
        </button>
      )}
    </div>
  );
}
