"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { ChevronDown, ChevronRight, ArrowUpDown, Download, MoreVertical, Trash2 } from "lucide-react";
import type { LeadRow } from "@/lib/leads/data";
import type { GroupByKey } from "@/lib/leads/search";
import { PriorityStars, TagPill } from "@/components/crm/bits";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuTrigger, MenuContent, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { formatINR, cn } from "@/lib/utils";
import { ACTIVITY_STATE_COLOR } from "@/lib/ist";
import { bulkAssign, bulkChangeStage, bulkAddTag, bulkArchive, deleteLeads } from "@/app/actions/leads";
import { useToast } from "@/components/ui/toast";

type Meta = {
  stages: { id: string; name: string }[];
  salespeople: { id: string; name: string | null; email: string }[];
  tags: { id: string; name: string; color: number }[];
};

const COLUMNS: { key: string; label: string; sortable?: boolean; className?: string }[] = [
  { key: "name", label: "Opportunity", sortable: true },
  { key: "institutionName", label: "Institution", sortable: true },
  { key: "city", label: "City", sortable: true },
  { key: "stageName", label: "Stage" },
  { key: "expectedRevenue", label: "Expected Revenue", sortable: true, className: "text-right" },
  { key: "priority", label: "Priority", sortable: true },
  { key: "salesperson", label: "Salesperson" },
];

export function ListView({
  rows,
  groupBy,
  meta,
  canAssign = true,
}: {
  rows: LeadRow[];
  groupBy?: GroupByKey;
  meta: Meta;
  canAssign?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const spRaw = sp.toString();
  const spString = spRaw ? `?${spRaw}` : "";
  const { toast } = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const allSelected = rows.length > 0 && selected.size === rows.length;

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));
  }
  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  function sortBy(key: string) {
    const params = new URLSearchParams(sp.toString());
    const cur = params.get("sort");
    const dir = params.get("dir");
    if (cur === key && dir === "asc") params.set("dir", "desc");
    else {
      params.set("sort", key);
      params.set("dir", "asc");
    }
    router.push(`${pathname}?${params.toString()}`);
  }

  const groups = useMemo(() => groupRows(rows, groupBy, meta), [rows, groupBy, meta]);

  async function doBulk(fn: () => Promise<{ ok: boolean; error?: string }>) {
    const res = await fn();
    if (!res.ok) toast({ kind: "danger", title: "Bulk action failed", message: res.error });
    else {
      toast({ title: "Done" });
      setSelected(new Set());
      router.refresh();
    }
  }

  async function doDelete(deleteIds: string[]) {
    if (deleteIds.length === 0) return;
    const many = deleteIds.length > 1;
    if (
      !confirm(
        many
          ? `Permanently delete ${deleteIds.length} leads? This also removes their calls, meetings, activities and chatter. This cannot be undone.`
          : "Permanently delete this lead? This also removes its calls, meetings, activities and chatter. This cannot be undone."
      )
    )
      return;
    const res = await deleteLeads(deleteIds);
    if (!res.ok) {
      toast({ kind: "danger", title: "Delete failed", message: res.error });
      return;
    }
    const { deleted, blocked } = res.data ?? { deleted: 0, blocked: 0 };
    toast({
      title: `Deleted ${deleted} ${deleted === 1 ? "lead" : "leads"}`,
      message: blocked > 0 ? `${blocked} skipped — not yours to delete.` : undefined,
    });
    setSelected(new Set());
    router.refresh();
  }

  const ids = [...selected];

  return (
    <div className="flex h-full flex-col overflow-auto bg-white">
      {/* bulk bar */}
      {selected.size > 0 && (
        <div className="sticky top-0 z-10 flex items-center gap-3 border-b border-gray-200 bg-brand/5 px-3 py-2 text-md">
          <span className="font-medium text-gray-700">{selected.size} selected</span>
          <Menu>
            <MenuTrigger className="o-btn o-btn-secondary py-1">Actions</MenuTrigger>
            <MenuContent>
              {canAssign && (
                <>
                  <MenuLabel>Assign to</MenuLabel>
                  {meta.salespeople.map((u) => (
                    <MenuItem key={u.id} onSelect={() => doBulk(() => bulkAssign(ids, u.id))}>
                      {u.name || u.email}
                    </MenuItem>
                  ))}
                </>
              )}
              <MenuLabel>Change stage</MenuLabel>
              {meta.stages.map((s) => (
                <MenuItem key={s.id} onSelect={() => doBulk(() => bulkChangeStage(ids, s.id))}>
                  {s.name}
                </MenuItem>
              ))}
              <MenuLabel>Add tag</MenuLabel>
              {meta.tags.slice(0, 8).map((t) => (
                <MenuItem key={t.id} onSelect={() => doBulk(() => bulkAddTag(ids, t.id))}>
                  {t.name}
                </MenuItem>
              ))}
              <MenuItem onSelect={() => doBulk(() => bulkArchive(ids))}>Archive</MenuItem>
              <MenuSeparator />
              <MenuItem
                className="text-o-danger"
                onSelect={() => doDelete(ids)}
              >
                <Trash2 size={14} /> Delete {selected.size} {selected.size === 1 ? "lead" : "leads"}…
              </MenuItem>
            </MenuContent>
          </Menu>
          <button className="o-btn o-btn-ghost py-1" onClick={() => exportCsv(rows.filter((r) => selected.has(r.id)))}>
            <Download size={14} /> Export
          </button>
        </div>
      )}

      <table className="w-full border-collapse text-base">
        <thead className="sticky top-0 z-[5] bg-[#e9eefb] text-left text-xs uppercase tracking-wide text-gray-500">
          <tr>
            <th className="w-9 border-b-[1.5px] border-[#d5e1f2] px-2 py-2.5">
              <input type="checkbox" checked={allSelected} onChange={toggleAll} />
            </th>
            {COLUMNS.map((c) => (
              <th key={c.key} className={cn("border-b-[1.5px] border-[#d5e1f2] px-2 py-2.5 font-display font-extrabold", c.className)}>
                {c.sortable ? (
                  <button className="inline-flex items-center gap-1 hover:text-brand" onClick={() => sortBy(c.key)}>
                    {c.label} <ArrowUpDown size={12} className="opacity-50" />
                  </button>
                ) : (
                  c.label
                )}
              </th>
            ))}
            <th className="w-10 border-b-[1.5px] border-[#d5e1f2] px-2 py-2.5" />
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <GroupBlock key={g.key} group={g} selected={selected} toggle={toggle} onDelete={doDelete} spString={spString} />
          ))}
          {rows.length === 0 && (
            <tr>
              <td colSpan={COLUMNS.length + 2} className="py-16 text-center text-gray-400">
                No leads match the current filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {!groupBy && rows.length > 0 && (
        <div className="flex justify-end border-t border-gray-200 px-3 py-2 text-md">
          <button className="o-btn o-btn-ghost" onClick={() => exportCsv(rows)}>
            <Download size={14} /> Export all to CSV
          </button>
        </div>
      )}
    </div>
  );
}

type Group = { key: string; label: string; rows: LeadRow[]; subtotal: number };

function GroupBlock({
  group,
  selected,
  toggle,
  onDelete,
  spString,
}: {
  group: Group;
  selected: Set<string>;
  toggle: (id: string) => void;
  onDelete: (ids: string[]) => void;
  spString: string;
}) {
  const [open, setOpen] = useState(true);
  const grouped = group.key !== "__all__";
  return (
    <>
      {grouped && (
        <tr className="bg-[#eef3fc]">
          <td colSpan={5} className="px-2 py-2">
            <button className="inline-flex items-center gap-1.5 font-display font-extrabold text-gray-800" onClick={() => setOpen((o) => !o)}>
              {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              {group.label} <span className="o-pill bg-brand/15 text-brand">{group.rows.length}</span>
            </button>
          </td>
          <td className="px-2 py-2 text-right font-display font-extrabold text-gray-800">{formatINR(group.subtotal)}</td>
          <td colSpan={2} />
        </tr>
      )}
      {(!grouped || open) &&
        group.rows.map((r) => (
          <tr key={r.id} className="border-b border-[#e3eaf6] transition-colors hover:bg-[#eef3fc]">
            <td className="px-2 py-2.5">
              <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
            </td>
            <td className="px-2 py-2.5">
              <Link href={`/crm/leads/${r.id}${spString}`} className="font-bold text-gray-900 hover:text-brand">
                {r.name}
              </Link>
              {r.tags.length > 0 && (
                <span className="ml-1 inline-flex gap-1">
                  {r.tags.slice(0, 3).map((t) => (
                    <TagPill key={t.id} name={t.name} color={t.color} />
                  ))}
                </span>
              )}
            </td>
            <td className="px-2 py-2.5 text-gray-600">{r.institutionName}</td>
            <td className="px-2 py-2.5 text-gray-600">{r.city}</td>
            <td className="px-2 py-2.5">
              <span className="o-chip">{r.stageName}</span>
            </td>
            <td className="px-2 py-2.5 text-right text-gray-700">{formatINR(r.expectedRevenue)}</td>
            <td className="px-2 py-2.5">
              <PriorityStars value={r.priority} />
            </td>
            <td className="px-2 py-2.5">
              {r.salesperson && (
                <Avatar name={r.salesperson.name} email={r.salesperson.email} image={r.salesperson.image} color={r.salesperson.color} size={22} />
              )}
            </td>
            <td className="px-2 py-2.5">
              <div className="flex items-center justify-end gap-1.5">
                {r.activityState !== "none" && (
                  <span className="inline-block h-2 w-2 rounded-full" style={{ background: ACTIVITY_STATE_COLOR[r.activityState] }} />
                )}
                <Menu>
                  <MenuTrigger className="rounded p-1 text-gray-400 hover:bg-gray-200 hover:text-gray-700">
                    <MoreVertical size={15} />
                  </MenuTrigger>
                  <MenuContent align="end">
                    <MenuItem asChildHref={`/crm/leads/${r.id}`}>Open</MenuItem>
                    <MenuSeparator />
                    <MenuItem className="text-o-danger" onSelect={() => onDelete([r.id])}>
                      <Trash2 size={14} /> Delete lead…
                    </MenuItem>
                  </MenuContent>
                </Menu>
              </div>
            </td>
          </tr>
        ))}
    </>
  );
}

function groupRows(rows: LeadRow[], groupBy: GroupByKey | undefined, meta: Meta): Group[] {
  if (!groupBy) return [{ key: "__all__", label: "All", rows, subtotal: sum(rows) }];
  const map = new Map<string, LeadRow[]>();
  for (const r of rows) {
    const key = groupKey(r, groupBy);
    (map.get(key) || map.set(key, []).get(key)!).push(r);
  }
  return [...map.entries()]
    .map(([key, rs]) => ({ key, label: groupLabel(key, groupBy, meta), rows: rs, subtotal: sum(rs) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

function groupKey(r: LeadRow, g: GroupByKey): string {
  switch (g) {
    case "stage": return r.stageName;
    case "salesperson": return r.salesperson?.id || "none";
    case "institutionType": return r.institutionType;
    case "city": return r.city || "—";
    case "tag": return r.tags[0]?.name || "—";
    case "createdMonth": return r.createdAt.slice(0, 7);
    default: return "—";
  }
}
function groupLabel(key: string, g: GroupByKey, meta: Meta): string {
  if (g === "salesperson") {
    if (key === "none") return "Unassigned";
    const u = meta.salespeople.find((x) => x.id === key);
    return u?.name || u?.email || key;
  }
  return key;
}
function sum(rows: LeadRow[]) {
  return rows.reduce((n, r) => n + r.expectedRevenue, 0);
}

function exportCsv(rows: LeadRow[]) {
  const headers = ["Opportunity", "Institution", "Type", "City", "Stage", "Expected Revenue", "Probability", "Priority", "Contact", "Email", "Phone", "Salesperson"];
  const lines = rows.map((r) =>
    [r.name, r.institutionName, r.institutionType, r.city, r.stageName, r.expectedRevenue, r.probability, r.priority, r.contactName, r.email, r.phone, r.salesperson?.name || r.salesperson?.email || ""]
      .map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`)
      .join(",")
  );
  const csv = [headers.join(","), ...lines].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
