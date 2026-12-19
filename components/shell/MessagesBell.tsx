"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";

const PULSE_MS = 6000;

/**
 * Navbar "Chat" link + lightweight visibility-aware live sync.
 * Polls `/api/crm/pulse` (1 cheap SQL query) only while the tab is visible:
 * updates the unread badge and calls `router.refresh()` when another user
 * updates CRM data.
 */
export function MessagesBell({
  initialUnread = 0,
  initialVersion = "",
}: {
  initialUnread?: number;
  initialVersion?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [unread, setUnread] = useState(initialUnread);
  const versionRef = useRef(initialVersion);
  const lastPollRef = useRef(Date.now());
  const active = pathname.startsWith("/crm/messages");

  useEffect(() => {
    setUnread(initialUnread);
  }, [initialUnread]);

  useEffect(() => {
    if (initialVersion) versionRef.current = initialVersion;
  }, [initialVersion]);

  useEffect(() => {
    let alive = true;

    async function poll() {
      if (document.visibilityState !== "visible") return;
      lastPollRef.current = Date.now();
      try {
        const res = await fetch("/api/crm/pulse", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const d = await res.json();
        if (typeof d.unread === "number") setUnread(d.unread);
        if (typeof d.v === "string" && d.v) {
          const prev = versionRef.current;
          versionRef.current = d.v;
          if (
            prev &&
            d.v !== prev &&
            !pathname.startsWith("/crm/messages") &&
            !document.querySelector('[role="dialog"]')
          ) {
            router.refresh();
          }
        }
      } catch {
        /* transient — retry next tick */
      }
    }

    function onVisibility() {
      if (document.visibilityState === "visible" && Date.now() - lastPollRef.current > 2500) {
        poll();
      }
    }

    const id = setInterval(poll, PULSE_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pathname, router]);

  return (
    <Link
      href="/crm/messages"
      className={`relative rounded px-3 py-1.5 text-md text-white hover:bg-white/10 ${active ? "bg-white/15" : ""}`}
    >
      <span className="inline-flex items-center gap-1">
        <MessageCircle size={14} /> Chat
      </span>
      {unread > 0 && (
        <span className="absolute right-0 top-0 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-white px-1 text-[10px] font-bold text-brand shadow">
          {unread > 99 ? "99+" : unread}
        </span>
      )}
    </Link>
  );
}
