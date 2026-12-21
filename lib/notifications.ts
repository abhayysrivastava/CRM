"use client";

import { playChatNotification } from "@/lib/fx";
import { formatIST } from "@/lib/ist";

let activeThreadKey: string | null = null;
const seenIds = new Set<string>();

/** Track which DM (`dm:<userId>`) or group (`grp:<groupId>`) thread is currently open. */
export function setActiveChatThread(key: string | null) {
  activeThreadKey = key;
}

export function getActiveChatThread(): string | null {
  return activeThreadKey;
}

/** Seed initial IDs on page load so historical messages/updates do not fire notifications. */
export function seedSeenNotification(id?: string | null) {
  if (id) seenIds.add(id);
}

export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  if (Notification.permission !== "default") return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export type ToastTrigger = (t: {
  kind?: "success" | "warning" | "danger" | "info";
  title: string;
  message?: string;
  meta?: string;
  href?: string;
}) => void;

export type IncomingNotification = {
  id: string;
  kind: "message" | "update";
  title: string;
  preview: string;
  href: string;
  at: string;
  activeChatKey?: string | null;
};

/**
 * Unified handler for new incoming chat messages and CRM updates:
 * - Deduplicates by `id`
 * - Plays WhatsApp-style chime for messages when not viewing that focused thread
 * - Shows a clickable toast pop-up with sender, preview, and timestamp
 * - Dispatches a native browser Notification when tab is hidden or unfocused
 */
export function notifyIncomingUpdate(item: IncomingNotification, showToast: ToastTrigger) {
  if (!item.id || seenIds.has(item.id)) return;
  seenIds.add(item.id);
  if (seenIds.size > 200) {
    const first = seenIds.values().next().value;
    if (first) seenIds.delete(first);
  }

  const isVisible = typeof document !== "undefined" && document.visibilityState === "visible";
  const isFocused = typeof document !== "undefined" && document.hasFocus();
  const viewingSameThread =
    !!item.activeChatKey && isVisible && isFocused && activeThreadKey === item.activeChatKey;

  if (viewingSameThread) return;

  if (item.kind === "message") {
    playChatNotification();
  }

  const time = formatIST(item.at, "HH:mm");
  showToast({
    kind: "info",
    title: item.title,
    message: item.preview,
    meta: time,
    href: item.href,
  });

  // Native desktop push notification when minimized / backgrounded / unfocused.
  if ((!isVisible || !isFocused) && typeof window !== "undefined" && "Notification" in window) {
    if (Notification.permission === "granted") {
      try {
        const n = new Notification(item.title, {
          body: `${item.preview} (${time})`,
          tag: item.id,
        });
        n.onclick = () => {
          window.focus();
          window.location.assign(item.href);
          n.close();
        };
      } catch {
        /* ignore browser notification errors */
      }
    }
  }
}
