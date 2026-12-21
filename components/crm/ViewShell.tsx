"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { CrmControlPanel } from "./CrmControlPanel";
import { NewLeadDialog } from "./NewLeadDialog";
import { ImportLeadsDialog } from "./ImportLeadsDialog";
import type { SearchState } from "@/lib/leads/search";

type ViewKey = "kanban" | "list" | "calendar" | "pivot" | "activity";

export function ViewShell({
  breadcrumb,
  state,
  currentView,
  total,
  savedFilters,
  stages,
  salespeople,
  canAssign = true,
  children,
}: {
  breadcrumb: string;
  state: SearchState;
  currentView: ViewKey;
  total: number;
  savedFilters: { id: string; name: string; domain: unknown }[];
  stages: { id: string; name: string }[];
  salespeople: { id: string; name: string | null; email: string }[];
  canAssign?: boolean;
  children: React.ReactNode;
}) {
  const [newOpen, setNewOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const router = useRouter();

  // keyboard shortcuts
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || (e.target as HTMLElement)?.isContentEditable;
      if (e.altKey && (e.key === "c" || e.key === "C")) {
        e.preventDefault();
        setNewOpen(true);
      }
      if (e.key === "/" && !typing) {
        e.preventDefault();
        (document.querySelector("[data-search-input]") as HTMLInputElement)?.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [router]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <CrmControlPanel
        breadcrumb={breadcrumb}
        state={state}
        currentView={currentView}
        total={total}
        savedFilters={savedFilters}
        onNew={() => setNewOpen(true)}
        onImport={() => setImportOpen(true)}
      />
      <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
      <NewLeadDialog open={newOpen} onOpenChange={setNewOpen} stages={stages} salespeople={salespeople} canAssign={canAssign} />
      <ImportLeadsDialog open={importOpen} onOpenChange={setImportOpen} stages={stages} salespeople={salespeople} canAssign={canAssign} />
    </div>
  );
}
