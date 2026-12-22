"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useState } from "react";

const STORAGE_SALESPERSON_KEY = "crm_pipeline_salesperson";
const STORAGE_CHECKLIST_KEY = "crm_pipeline_checklist";

type PipelineFilterCtx = {
  salespersonId: string;
  checklist: string;
  setSalespersonId: (value: string) => void;
  setChecklist: (value: string) => void;
  clearFilters: () => void;
};

const Ctx = createContext<PipelineFilterCtx>({
  salespersonId: "",
  checklist: "",
  setSalespersonId: () => {},
  setChecklist: () => {},
  clearFilters: () => {},
});

export function usePipelineFilters() {
  return useContext(Ctx);
}

function syncUrlParam(key: string, value: string) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  if (value) url.searchParams.set(key, value);
  else url.searchParams.delete(key);
  const qs = url.searchParams.toString();
  const next = qs ? `${url.pathname}?${qs}` : url.pathname;
  window.history.replaceState(null, "", next);
}

export function PipelineFilterProvider({
  initialSalesperson = "",
  initialChecklist = "",
  children,
}: {
  initialSalesperson?: string;
  initialChecklist?: string;
  children: React.ReactNode;
}) {
  const [salespersonId, setSalespersonState] = useState(initialSalesperson);
  const [checklist, setChecklistState] = useState(initialChecklist);

  // Restore session selection synchronously before paint when returning via Back / Navbar / Link
  useLayoutEffect(() => {
    try {
      const url = new URL(window.location.href);
      const urlSp = url.searchParams.get("salespersonId");
      const urlCl = url.searchParams.get("checklist");

      if (urlSp !== null) {
        setSalespersonState(urlSp);
        if (urlSp) sessionStorage.setItem(STORAGE_SALESPERSON_KEY, urlSp);
        else sessionStorage.removeItem(STORAGE_SALESPERSON_KEY);
      } else {
        const savedSp = sessionStorage.getItem(STORAGE_SALESPERSON_KEY) || "";
        if (savedSp) {
          setSalespersonState(savedSp);
          syncUrlParam("salespersonId", savedSp);
        }
      }

      if (urlCl !== null) {
        setChecklistState(urlCl);
        if (urlCl) sessionStorage.setItem(STORAGE_CHECKLIST_KEY, urlCl);
        else sessionStorage.removeItem(STORAGE_CHECKLIST_KEY);
      } else {
        const savedCl = sessionStorage.getItem(STORAGE_CHECKLIST_KEY) || "";
        if (savedCl) {
          setChecklistState(savedCl);
          syncUrlParam("checklist", savedCl);
        }
      }
    } catch {
      /* ignore sessionStorage errors */
    }
  }, []);

  // Keep synced if browser history Back/Forward triggers popstate
  useEffect(() => {
    function onPopState() {
      try {
        const url = new URL(window.location.href);
        const sp = url.searchParams.get("salespersonId") ?? sessionStorage.getItem(STORAGE_SALESPERSON_KEY) ?? "";
        const cl = url.searchParams.get("checklist") ?? sessionStorage.getItem(STORAGE_CHECKLIST_KEY) ?? "";
        setSalespersonState(sp);
        setChecklistState(cl);
      } catch {
        /* ignore */
      }
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const setSalespersonId = useCallback((value: string) => {
    setSalespersonState(value);
    try {
      if (value) sessionStorage.setItem(STORAGE_SALESPERSON_KEY, value);
      else sessionStorage.removeItem(STORAGE_SALESPERSON_KEY);
    } catch {
      /* ignore */
    }
    syncUrlParam("salespersonId", value);
  }, []);

  const setChecklist = useCallback((value: string) => {
    setChecklistState(value);
    try {
      if (value) sessionStorage.setItem(STORAGE_CHECKLIST_KEY, value);
      else sessionStorage.removeItem(STORAGE_CHECKLIST_KEY);
    } catch {
      /* ignore */
    }
    syncUrlParam("checklist", value);
  }, []);

  const clearFilters = useCallback(() => {
    setSalespersonState("");
    setChecklistState("");
    try {
      sessionStorage.removeItem(STORAGE_SALESPERSON_KEY);
      sessionStorage.removeItem(STORAGE_CHECKLIST_KEY);
    } catch {
      /* ignore */
    }
    syncUrlParam("salespersonId", "");
    syncUrlParam("checklist", "");
  }, []);

  return (
    <Ctx.Provider value={{ salespersonId, checklist, setSalespersonId, setChecklist, clearFilters }}>
      {children}
    </Ctx.Provider>
  );
}
