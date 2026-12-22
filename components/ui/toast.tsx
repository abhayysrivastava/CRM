"use client";

import { createContext, useContext, useState, useCallback, useEffect } from "react";
import { useRouter } from "next/navigation";
import { X, CheckCircle2, AlertTriangle, Info, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { installAudioUnlock } from "@/lib/fx";

export type ToastKind = "success" | "warning" | "danger" | "info";
export type ToastInput = {
  kind?: ToastKind;
  title: string;
  message?: string;
  meta?: string;
  href?: string;
};
type Toast = ToastInput & { id: number; kind: ToastKind };

type ToastCtx = {
  toast: (t: ToastInput) => void;
};

const Ctx = createContext<ToastCtx>({ toast: () => {} });

export function useToast() {
  return useContext(Ctx);
}

const BORDER: Record<ToastKind, string> = {
  success: "var(--o-success)",
  warning: "var(--o-warning)",
  danger: "var(--o-danger)",
  info: "var(--o-info)",
};

const ICON: Record<ToastKind, React.ReactNode> = {
  success: <CheckCircle2 size={18} style={{ color: "var(--o-success)" }} />,
  warning: <AlertTriangle size={18} style={{ color: "var(--o-warning)" }} />,
  danger: <XCircle size={18} style={{ color: "var(--o-danger)" }} />,
  info: <Info size={18} style={{ color: "var(--o-info)" }} />,
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const router = useRouter();

  useEffect(() => {
    installAudioUnlock();
  }, []);

  const remove = useCallback((id: number) => {
    setToasts((t) => t.filter((x) => x.id !== id));
  }, []);

  const toast = useCallback(
    ({ kind = "success", title, message, meta, href }: ToastInput) => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t.slice(-4), { id, kind, title, message, meta, href }]);
      setTimeout(() => remove(id), 6000);
    },
    [remove]
  );

  return (
    <Ctx.Provider value={{ toast }}>
      {children}
      <div
        className="pointer-events-none fixed right-3 top-14 z-[9999] flex w-[calc(100vw-1.5rem)] max-w-sm flex-col gap-2 sm:right-4 sm:top-16"
        aria-live="polite"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.href ? "button" : undefined}
            tabIndex={t.href ? 0 : undefined}
            onClick={() => {
              if (!t.href) return;
              remove(t.id);
              router.push(t.href);
            }}
            onKeyDown={(e) => {
              if (t.href && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                remove(t.id);
                router.push(t.href);
              }
            }}
            className={cn(
              "pointer-events-auto animate-slide-in flex items-start gap-2 rounded-o border border-gray-200 border-l-4 bg-white p-3 shadow-toast transition",
              t.href && "cursor-pointer hover:bg-gray-50"
            )}
            style={{ borderLeftColor: BORDER[t.kind] }}
          >
            <div className="mt-0.5 shrink-0">{ICON[t.kind]}</div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-md font-semibold text-gray-800">{t.title}</span>
                {t.meta && <span className="shrink-0 text-[11px] font-medium text-gray-400">{t.meta}</span>}
              </div>
              {t.message && <div className="mt-0.5 line-clamp-2 text-sm text-gray-600">{t.message}</div>}
              {t.href && <div className="mt-1 text-[11px] font-semibold text-brand">Click to open →</div>}
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                remove(t.id);
              }}
              aria-label="Dismiss notification"
              className="shrink-0 text-gray-400 hover:text-gray-700"
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
