"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { MessageCircle } from "lucide-react";
import { useToast } from "@/components/ui/toast";
import { notifyIncomingUpdate, seedSeenNotification } from "@/lib/notifications";
import type { CrmPulse } from "@/lib/queries/pulse";

const PULSE_VISIBLE_MS = 6000;
const PULSE_HIDDEN_MS = 15000;

/**
 * Navbar "Chat" link + lightweight visibility-aware live sync.
 * Polls `/api/crm/pulse` every 6s while visible (and throttled 15s while
 * hidden/minimized so chat sounds & native browser push notifications still fire).
 */
export function MessagesBell({
  initialUnread = 0,
  initialVersion = "",
  initialLatestMsgId = null,
  initialLatestUpdateId = null,
}: {
  initialUnread?: number;
  initialVersion?: string;
  initialLatestMsgId?: string | null;
  initialLatestUpdateId?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { toast } = useToast();
  const [unread, setUnread] = useState(initialUnread);
  const versionRef = useRef(initialVersion);
  const renderedVersionRef = useRef(initialVersion);
  const lastPollRef = useRef(Date.now());
  const active = pathname.startsWith("/crm/messages");

  useEffect(() => {
    seedSeenNotification(initialLatestMsgId);
    seedSeenNotification(initialLatestUpdateId);
  }, [initialLatestMsgId, initialLatestUpdateId]);

  useEffect(() => {
    setUnread(initialUnread);
  }, [initialUnread]);

  useEffect(() => {
    if (initialVersion) {
      versionRef.current = initialVersion;
      renderedVersionRef.current = initialVersion;
    }
  }, [initialVersion]);

  useEffect(() => {
    let alive = true;

    async function poll(force = false) {
      const visible = document.visibilityState === "visible";
      const minGap = visible ? 2500 : PULSE_HIDDEN_MS - 1000;
      if (!force && Date.now() - lastPollRef.current < minGap) return;
      lastPollRef.current = Date.now();
      try {
        const res = await fetch("/api/crm/pulse", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const d: CrmPulse = await res.json();
        if (typeof d.unread === "number") setUnread(d.unread);

        if (d.latestMsg) {
          const msg = d.latestMsg;
          const activeChatKey = msg.kind === "dm" ? `dm:${msg.targetId}` : `grp:${msg.targetId}`;
          const href =
            msg.kind === "dm"
              ? `/crm/messages?with=${encodeURIComponent(msg.targetId)}`
              : `/crm/messages?group=${encodeURIComponent(msg.targetId)}`;
          notifyIncomingUpdate(
            {
              id: msg.id,
              kind: "message",
              title: msg.title,
              preview: msg.preview,
              href,
              at: msg.createdAt,
              activeChatKey,
            },
            toast
          );
        }

        if (d.latestUpdate) {
          const upd = d.latestUpdate;
          notifyIncomingUpdate(
            {
              id: upd.id,
              kind: "update",
              title: upd.title,
              preview: upd.preview,
              href: `/crm/leads/${upd.leadId}`,
              at: upd.createdAt,
            },
            toast
          );
        }

        if (typeof d.v === "string" && d.v) {
          versionRef.current = d.v;
          if (
            visible &&
            renderedVersionRef.current &&
            d.v !== renderedVersionRef.current &&
            !pathname.startsWith("/crm/messages") &&
            !document.querySelector('[role="dialog"]')
          ) {
            renderedVersionRef.current = d.v;
            router.refresh();
          }
        }
      } catch {
        /* transient — retry next tick */
      }
    }

    function onVisibility() {
      if (document.visibilityState === "visible") {
        if (
          renderedVersionRef.current &&
          versionRef.current &&
          versionRef.current !== renderedVersionRef.current &&
          !pathname.startsWith("/crm/messages") &&
          !document.querySelector('[role="dialog"]')
        ) {
          renderedVersionRef.current = versionRef.current;
          router.refresh();
        }
        if (Date.now() - lastPollRef.current > 2500) poll(true);
      }
    }

    const id = setInterval(() => poll(false), PULSE_VISIBLE_MS);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [pathname, router, toast]);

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
