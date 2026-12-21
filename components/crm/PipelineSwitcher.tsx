"use client";

import { useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { ChevronDown, GitBranch, Plus, Pencil, Trash2, Check, Lock, Users, CheckSquare, UserCheck, RotateCcw } from "lucide-react";
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { createPipeline, renamePipeline, deletePipeline } from "@/app/actions/pipelines";
import type { PipelineLite } from "@/lib/queries/pipelines";

export function PipelineSwitcher({
  current,
  pipelines,
  salespeople = [],
}: {
  current: PipelineLite;
  pipelines: PipelineLite[];
  salespeople?: { id: string; name: string | null; email: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const { toast } = useToast();
  const [pending, start] = useTransition();

  const shared = pipelines.filter((p) => p.isDefault);
  const mine = pipelines.filter((p) => p.isMine && !p.isDefault);
  const others = pipelines.filter((p) => !p.isMine && !p.isDefault);

  function go(id: string) {
    const params = new URLSearchParams(sp.toString());
    params.set("pipeline", id);
    router.push(`${pathname}?${params.toString()}`);
  }

  function updateQuery(key: "salespersonId" | "checklist", value: string) {
    const params = new URLSearchParams(sp.toString());
    if (value) params.set(key, value);
    else params.delete(key);
    router.push(`${pathname}?${params.toString()}`);
  }

  function clearPipelineFilters() {
    const params = new URLSearchParams(sp.toString());
    params.delete("salespersonId");
    params.delete("checklist");
    router.push(`${pathname}?${params.toString()}`);
  }

  const activeSalesperson = sp.get("salespersonId") || "";
  const activeChecklist = sp.get("checklist") || "";

  function onNew() {
    const name = prompt("Name your new pipeline");
    if (!name || !name.trim()) return;
    start(async () => {
      const res = await createPipeline(name.trim());
      if (!res.ok) {
        toast({ kind: "danger", title: "Could not create pipeline", message: res.error });
        return;
      }
      toast({ title: "Pipeline created" });
      go(res.data!.id);
    });
  }

  function onRename() {
    const name = prompt("Rename pipeline", current.name);
    if (!name || !name.trim() || name.trim() === current.name) return;
    start(async () => {
      const res = await renamePipeline(current.id, name.trim());
      if (!res.ok) {
        toast({ kind: "danger", title: "Rename failed", message: res.error });
        return;
      }
      router.refresh();
    });
  }

  function onDelete() {
    if (!confirm(`Delete the pipeline "${current.name}"? It must be empty of leads.`)) return;
    start(async () => {
      const res = await deletePipeline(current.id);
      if (!res.ok) {
        toast({ kind: "danger", title: "Cannot delete", message: res.error });
        return;
      }
      toast({ title: "Pipeline deleted" });
      const fallback = pipelines.find((p) => p.isDefault) ?? pipelines.find((p) => p.id !== current.id);
      if (fallback) go(fallback.id);
      else router.refresh();
    });
  }

  const Item = (p: PipelineLite) => (
    <MenuItem key={p.id} onSelect={() => go(p.id)} className={p.id === current.id ? "font-semibold text-brand" : ""}>
      <span className="flex w-4 justify-center">{p.id === current.id && <Check size={14} />}</span>
      {p.isDefault ? <Users size={13} className="text-gray-400" /> : <Lock size={13} className="text-gray-400" />}
      <span className="flex-1 truncate">{p.name}</span>
      {p.ownerName && <span className="text-xs text-gray-400">{p.ownerName}</span>}
    </MenuItem>
  );

  return (
    <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-3 py-1.5">
      <Menu>
        <MenuTrigger className="flex items-center gap-2 rounded-o px-2 py-1.5 text-md font-semibold text-gray-800 hover:bg-gray-100">
          <GitBranch size={15} className="text-brand" />
          <span className="max-w-[240px] truncate">{current.name}</span>
          {!current.isDefault && !current.isMine && current.ownerName && (
            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-500">
              {current.ownerName}
            </span>
          )}
          <ChevronDown size={14} className="text-gray-400" />
        </MenuTrigger>
        <MenuContent className="min-w-[280px]">
          {shared.length > 0 && <MenuLabel>Shared</MenuLabel>}
          {shared.map(Item)}
          {mine.length > 0 && <MenuLabel>My pipelines</MenuLabel>}
          {mine.map(Item)}
          {others.length > 0 && <MenuLabel>Team pipelines</MenuLabel>}
          {others.map(Item)}
          <MenuSeparator />
          <MenuItem onSelect={onNew}>
            <Plus size={14} /> New pipeline…
          </MenuItem>
        </MenuContent>
      </Menu>

      {current.canEdit && !current.isDefault && (
        <>
          <button
            className="rounded p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
            title="Rename pipeline"
            disabled={pending}
            onClick={onRename}
          >
            <Pencil size={15} />
          </button>
          <button
            className="rounded p-1.5 text-gray-400 hover:bg-red-50 hover:text-o-danger"
            title="Delete pipeline"
            disabled={pending}
            onClick={onDelete}
          >
            <Trash2 size={15} />
          </button>
        </>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {salespeople.length > 0 && (
          <label className="flex items-center gap-1 rounded-o border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-600">
            <UserCheck size={13} className="text-gray-400" />
            <select
              aria-label="Filter by salesperson"
              className="bg-transparent text-xs font-medium text-gray-700 outline-none"
              value={activeSalesperson}
              onChange={(e) => updateQuery("salespersonId", e.target.value)}
            >
              <option value="">All Salespeople</option>
              <option value="__unassigned__">(Unassigned)</option>
              {salespeople.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name || u.email}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="flex items-center gap-1 rounded-o border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-600">
          <CheckSquare size={13} className="text-gray-400" />
          <select
            aria-label="Filter by checklist status"
            className="bg-transparent text-xs font-medium text-gray-700 outline-none"
            value={activeChecklist}
            onChange={(e) => updateQuery("checklist", e.target.value)}
          >
            <option value="">All Checklists</option>
            <option value="complete">Checklist Complete</option>
            <option value="incomplete">Checklist Pending</option>
            <option value="none">No Checklist</option>
          </select>
        </label>

        {(activeSalesperson || activeChecklist) && (
          <button
            type="button"
            onClick={clearPipelineFilters}
            className="inline-flex items-center gap-1 rounded-o px-1.5 py-1 text-xs text-gray-500 hover:bg-gray-100 hover:text-gray-700"
            title="Clear salesperson & checklist filters"
          >
            <RotateCcw size={12} /> Clear
          </button>
        )}

        <button
          className="flex items-center gap-1 rounded-o px-2 py-1.5 text-sm font-semibold text-brand hover:bg-gray-100"
          disabled={pending}
          onClick={onNew}
        >
          <Plus size={14} /> New pipeline
        </button>
      </div>
    </div>
  );
}
