"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import {
  Search, Send, MessagesSquare, Paperclip, Download, File as FileIcon, Megaphone, Users,
  Plus, UserPlus, Pencil, LogOut, Trash2, Settings2, Check, X, Volume2, VolumeX, Bell, BellOff,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { RoleBadge } from "@/components/ui/RoleBadge";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { ROLE_LABEL } from "@/lib/roles";
import { isChatSoundMuted, setChatSoundMuted, playChatNotification } from "@/lib/fx";
import {
  setActiveChatThread,
  notifyIncomingUpdate,
  seedSeenNotification,
  getNotificationPermission,
  requestNotificationPermission,
} from "@/lib/notifications";
import { sendDirectMessage, broadcastMessage, confirmAttachment } from "@/app/actions/messages";
import {
  createGroup, sendGroupMessage, confirmGroupAttachment, renameGroup,
  addGroupMembers, removeGroupMember, leaveGroup, deleteGroup, fetchGroupDetail,
} from "@/app/actions/groups";
import type { Conversation, ChatMessage } from "@/lib/queries/messages";
import type { BroadcastGroup } from "@/lib/queries/broadcast";
import type { GroupSummary, GroupChatMessage, GroupDetail } from "@/lib/queries/groups";
import type { Role } from "@prisma/client";

const POLL_MS = 2500;
const MAX_BYTES = 1024 * 1024 * 1024; // 1 GiB

type UploadRow = {
  id: string;
  scope: string; // "dm:<userId>" | "grp:<groupId>"
  name: string;
  size: number;
  type: string;
  progress: number;
  failed?: boolean;
};

function timeLabel(iso: string) {
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const days = Math.round((now.getTime() - d.getTime()) / 86400000);
  if (days < 7) return d.toLocaleDateString([], { weekday: "short" });
  return d.toLocaleDateString([], { day: "2-digit", month: "short" });
}

function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let i = -1;
  let v = n;
  do {
    v /= 1024;
    i++;
  } while (v >= 1024 && i < units.length - 1);
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

/** Ask the server for a URL to upload to (R2 presigned URL, or the local route). */
async function presignUpload(
  target: { to?: string; group?: string },
  file: File
): Promise<{ key: string; uploadUrl: string; mode: string; contentType: string }> {
  const res = await fetch("/api/messages/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...target, fileName: file.name, fileType: file.type, size: file.size }),
  });
  if (!res.ok) {
    let msg = "Could not start the upload.";
    try {
      msg = (await res.json()).error || msg;
    } catch {
      /* keep default */
    }
    throw new Error(msg);
  }
  return res.json();
}

/** PUT the raw file to the given URL via XHR so we get real progress events. */
function putWithProgress(
  uploadUrl: string,
  file: File,
  contentType: string,
  onProgress: (pct: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", contentType || "application/octet-stream");
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`Upload failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Network error during upload."));
    xhr.send(file);
  });
}

export function MessagesClient({
  meId,
  initialConversations,
  broadcastGroups = [],
  initialGroups = [],
  canCreateGroups = false,
  initialWith = null,
  initialGroup = null,
}: {
  meId: string;
  initialConversations: Conversation[];
  broadcastGroups?: BroadcastGroup[];
  initialGroups?: GroupSummary[];
  canCreateGroups?: boolean;
  initialWith?: string | null;
  initialGroup?: string | null;
}) {
  const { toast } = useToast();
  const searchParams = useSearchParams();
  const [conversations, setConversations] = useState<Conversation[]>(initialConversations);
  const [groups, setGroups] = useState<GroupSummary[]>(initialGroups);

  const [selectedId, setSelectedId] = useState<string | null>(initialWith);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(initialWith ? null : initialGroup);
  const [broadcast, setBroadcast] = useState<BroadcastGroup | null>(null);
  const [chatMuted, setChatMuted] = useState(false);
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | "unsupported">("default");

  const [thread, setThread] = useState<ChatMessage[]>([]);
  const [groupThread, setGroupThread] = useState<GroupChatMessage[]>([]);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [peerTyping, setPeerTyping] = useState(false);

  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [gDraft, setGDraft] = useState("");
  const [bDraft, setBDraft] = useState("");
  const [sending, start] = useTransition();
  const [gSending, startGroup] = useTransition();
  const [bSending, startBroadcast] = useTransition();

  // create-group dialog
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newMembers, setNewMembers] = useState<Set<string>>(new Set());
  const [memberQuery, setMemberQuery] = useState("");
  const [creating, startCreate] = useTransition();

  // manage-group dialog
  const [manageOpen, setManageOpen] = useState(false);
  const [detail, setDetail] = useState<GroupDetail | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const selectedRef = useRef<string | null>(null);
  const groupRef = useRef<string | null>(null);
  const lastTypingSent = useRef(0);
  selectedRef.current = selectedId;
  groupRef.current = selectedGroupId;

  // Track active chat thread for sound/toast suppression + deep-link via ?with / ?group.
  useEffect(() => {
    setActiveChatThread(selectedId ? `dm:${selectedId}` : selectedGroupId ? `grp:${selectedGroupId}` : null);
    return () => setActiveChatThread(null);
  }, [selectedId, selectedGroupId]);

  useEffect(() => {
    const w = searchParams.get("with");
    const g = searchParams.get("group");
    if (w) {
      setBroadcast(null);
      setSelectedGroupId(null);
      setSelectedId(w);
    } else if (g) {
      setBroadcast(null);
      setSelectedId(null);
      setSelectedGroupId(g);
    }
  }, [searchParams]);

  // Seed seen message IDs and sync audio/notification settings on mount.
  useEffect(() => {
    for (const c of initialConversations) {
      if (c.lastId) seedSeenNotification(`dm:${c.lastId}`);
    }
    for (const g of initialGroups) {
      if (g.lastId) seedSeenNotification(`grp:${g.lastId}`);
    }
    setChatMuted(isChatSoundMuted());
    setNotifPerm(getNotificationPermission());
    const onSoundChange = () => setChatMuted(isChatSoundMuted());
    window.addEventListener("crm-sound-change", onSoundChange);
    return () => window.removeEventListener("crm-sound-change", onSoundChange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const poll = useCallback(async () => {
    const dm = selectedRef.current;
    const grp = groupRef.current;
    let url = "/api/messages";
    if (dm) url = `/api/messages?with=${encodeURIComponent(dm)}`;
    else if (grp) url = `/api/messages?group=${encodeURIComponent(grp)}`;
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (Array.isArray(data.conversations)) {
        setConversations(data.conversations);
        for (const c of data.conversations as Conversation[]) {
          if (c.lastId && c.unread > 0 && !c.lastFromMe && c.lastAt) {
            notifyIncomingUpdate(
              {
                id: `dm:${c.lastId}`,
                kind: "message",
                title: c.user.name,
                preview: c.lastBody || "New message",
                href: `/crm/messages?with=${encodeURIComponent(c.user.id)}`,
                at: c.lastAt,
                activeChatKey: `dm:${c.user.id}`,
              },
              toast
            );
          }
        }
      }
      if (Array.isArray(data.groups)) {
        setGroups(data.groups);
        for (const g of data.groups as GroupSummary[]) {
          if (g.lastId && g.unread > 0 && g.lastSender !== "You" && g.lastAt) {
            notifyIncomingUpdate(
              {
                id: `grp:${g.lastId}`,
                kind: "message",
                title: `${g.lastSender || "Team"} · ${g.name}`,
                preview: g.lastBody || "New group message",
                href: `/crm/messages?group=${encodeURIComponent(g.id)}`,
                at: g.lastAt,
                activeChatKey: `grp:${g.id}`,
              },
              toast
            );
          }
        }
      }
      if (dm && dm === selectedRef.current) {
        if (Array.isArray(data.thread)) {
          setThread(data.thread);
          const newest = (data.thread as ChatMessage[]).at(-1);
          if (newest && !newest.mine) {
            notifyIncomingUpdate(
              {
                id: `dm:${newest.id}`,
                kind: "message",
                title:
                  (data.conversations as Conversation[] | undefined)?.find((x) => x.user.id === dm)?.user.name ||
                  "New message",
                preview: newest.body?.trim() || (newest.file ? `📎 ${newest.file.name}` : "New message"),
                href: `/crm/messages?with=${encodeURIComponent(dm)}`,
                at: newest.createdAt,
                activeChatKey: `dm:${dm}`,
              },
              toast
            );
          }
        }
        setPeerTyping(!!data.typing);
      }
      if (grp && grp === groupRef.current && Array.isArray(data.groupThread)) {
        setGroupThread(data.groupThread);
        const newest = (data.groupThread as GroupChatMessage[]).at(-1);
        if (newest && !newest.mine) {
          notifyIncomingUpdate(
            {
              id: `grp:${newest.id}`,
              kind: "message",
              title: newest.senderName,
              preview: newest.body?.trim() || (newest.file ? `📎 ${newest.file.name}` : "New group message"),
              href: `/crm/messages?group=${encodeURIComponent(grp)}`,
              at: newest.createdAt,
              activeChatKey: `grp:${grp}`,
            },
            toast
          );
        }
      }
    } catch {
      /* transient — next poll will retry */
    }
  }, [toast]);

  // Load the thread when a conversation / group is opened.
  useEffect(() => {
    setThread([]);
    setPeerTyping(false);
    if (selectedId) poll();
  }, [selectedId, poll]);

  useEffect(() => {
    setGroupThread([]);
    if (selectedGroupId) poll();
  }, [selectedGroupId, poll]);

  // Poll for new messages / unread / typing changes only while the tab is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") poll();
    }, POLL_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [poll]);

  // Keep the thread scrolled to the newest message / typing bubble.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [thread, groupThread, uploads, peerTyping, selectedId, selectedGroupId]);

  const selected = conversations.find((c) => c.user.id === selectedId) || null;
  const selectedGroup = groups.find((g) => g.id === selectedGroupId) || null;
  const scope = selectedId ? `dm:${selectedId}` : selectedGroupId ? `grp:${selectedGroupId}` : null;
  const myUploads = uploads.filter((u) => u.scope === scope);

  const filtered = q.trim()
    ? conversations.filter((c) =>
        `${c.user.name} ${c.user.email}`.toLowerCase().includes(q.trim().toLowerCase())
      )
    : conversations;
  const filteredGroups = q.trim()
    ? groups.filter((g) => g.name.toLowerCase().includes(q.trim().toLowerCase()))
    : groups;

  function pingTyping(toUserId: string) {
    const now = Date.now();
    if (now - lastTypingSent.current < 2300) return;
    lastTypingSent.current = now;
    fetch(`/api/messages/typing?to=${encodeURIComponent(toUserId)}`, { method: "POST" }).catch(() => {});
  }

  function openUser(id: string) {
    setBroadcast(null);
    setSelectedGroupId(null);
    setSelectedId(id);
  }
  function openGroup(id: string) {
    setBroadcast(null);
    setSelectedId(null);
    setSelectedGroupId(id);
  }
  function openBroadcast(g: BroadcastGroup) {
    setSelectedId(null);
    setSelectedGroupId(null);
    setBroadcast(g);
    setBDraft("");
  }

  function send() {
    const body = draft.trim();
    if (!body || !selectedId) return;
    const toUserId = selectedId;
    const optimistic: ChatMessage = {
      id: `tmp-${Date.now()}`,
      body,
      senderId: meId,
      mine: true,
      createdAt: new Date().toISOString(),
      read: false,
      file: null,
    };
    setThread((t) => [...t, optimistic]);
    setDraft("");
    start(async () => {
      const res = await sendDirectMessage({ toUserId, body });
      if (!res.ok) {
        setThread((t) => t.filter((m) => m.id !== optimistic.id));
        setDraft(body);
        toast({ kind: "danger", title: "Message not sent", message: res.error });
        return;
      }
      poll();
    });
  }

  function sendGroup() {
    const body = gDraft.trim();
    if (!body || !selectedGroupId) return;
    const groupId = selectedGroupId;
    const optimistic: GroupChatMessage = {
      id: `tmp-${Date.now()}`,
      body,
      senderId: meId,
      mine: true,
      senderName: "You",
      senderColor: 5,
      senderImage: null,
      createdAt: new Date().toISOString(),
      file: null,
    };
    setGroupThread((t) => [...t, optimistic]);
    setGDraft("");
    startGroup(async () => {
      const res = await sendGroupMessage({ groupId, body });
      if (!res.ok) {
        setGroupThread((t) => t.filter((m) => m.id !== optimistic.id));
        setGDraft(body);
        toast({ kind: "danger", title: "Message not sent", message: res.error });
        return;
      }
      poll();
    });
  }

  function sendBroadcast() {
    const body = bDraft.trim();
    const group = broadcast;
    if (!body || !group) return;
    startBroadcast(async () => {
      const res = await broadcastMessage({ groupId: group.id, body });
      if (!res.ok) {
        toast({ kind: "danger", title: "Broadcast not sent", message: res.error });
        return;
      }
      setBDraft("");
      const n = res.data?.count ?? 0;
      toast({
        kind: "success",
        title: "Message sent",
        message: `Delivered privately to ${n} ${n === 1 ? "person" : "people"} in ${group.label}.`,
      });
      poll();
    });
  }

  function onPickFiles(list: FileList | null) {
    if (!list || !scope) return;
    const isGroup = !!selectedGroupId;
    const targetId = (selectedGroupId || selectedId)!;
    const uploadScope = scope;
    for (const file of Array.from(list)) {
      if (file.size > MAX_BYTES) {
        toast({ kind: "danger", title: "File too large", message: `${file.name} is over the 1 GB limit.` });
        continue;
      }
      if (file.size === 0) {
        toast({ kind: "danger", title: "Empty file", message: `${file.name} is empty.` });
        continue;
      }
      const uid = `up-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploads((u) => [
        ...u,
        { id: uid, scope: uploadScope, name: file.name, size: file.size, type: file.type, progress: 0 },
      ]);
      (async () => {
        try {
          const pre = await presignUpload(isGroup ? { group: targetId } : { to: targetId }, file);
          await putWithProgress(pre.uploadUrl, file, pre.contentType, (pct) =>
            setUploads((u) => u.map((r) => (r.id === uid ? { ...r, progress: pct } : r)))
          );
          const res = isGroup
            ? await confirmGroupAttachment({
                groupId: targetId,
                key: pre.key,
                fileName: file.name,
                fileType: file.type || "application/octet-stream",
              })
            : await confirmAttachment({
                toUserId: targetId,
                key: pre.key,
                fileName: file.name,
                fileType: file.type || "application/octet-stream",
              });
          if (!res.ok) throw new Error(res.error);
          setUploads((u) => u.filter((r) => r.id !== uid));
          poll();
        } catch (err) {
          setUploads((u) => u.map((r) => (r.id === uid ? { ...r, failed: true } : r)));
          toast({ kind: "danger", title: "Upload failed", message: (err as Error).message });
        }
      })();
    }
    if (fileRef.current) fileRef.current.value = "";
  }

  // ---- create group ----
  function toggleNewMember(id: string) {
    setNewMembers((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }
  function submitCreateGroup() {
    const name = newName.trim();
    if (!name || newMembers.size === 0) return;
    startCreate(async () => {
      const res = await createGroup({ name, memberIds: [...newMembers] });
      if (!res.ok) {
        toast({ kind: "danger", title: "Could not create group", message: res.error });
        return;
      }
      setCreateOpen(false);
      setNewName("");
      setNewMembers(new Set());
      setMemberQuery("");
      await poll();
      openGroup(res.data!.id);
      toast({ title: "Group created" });
    });
  }

  // ---- manage group ----
  async function openManage() {
    if (!selectedGroupId) return;
    setDetail(null);
    setManageOpen(true);
    const res = await fetchGroupDetail(selectedGroupId);
    if (res.ok) setDetail(res.data ?? null);
  }
  async function reloadDetail() {
    if (!selectedGroupId) return;
    const res = await fetchGroupDetail(selectedGroupId);
    if (res.ok) setDetail(res.data ?? null);
    poll();
  }

  const memberPickList = conversations.filter((c) =>
    memberQuery.trim()
      ? `${c.user.name} ${c.user.email}`.toLowerCase().includes(memberQuery.trim().toLowerCase())
      : true
  );

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* conversation list */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-gray-200 bg-white">
        <div className="border-b border-gray-200 px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-md font-extrabold text-gray-900">Messages</h1>
            <div className="flex items-center gap-1">
              {notifPerm !== "unsupported" && (
                <button
                  type="button"
                  onClick={async () => {
                    const p = await requestNotificationPermission();
                    setNotifPerm(p);
                    if (p === "granted") toast({ title: "Desktop alerts enabled" });
                    else if (p === "denied") {
                      toast({
                        kind: "warning",
                        title: "Desktop alerts blocked",
                        message: "Allow notifications for this site in browser settings.",
                      });
                    }
                  }}
                  title={
                    notifPerm === "granted"
                      ? "Desktop alerts enabled"
                      : notifPerm === "denied"
                        ? "Desktop alerts blocked in browser settings"
                        : "Enable desktop notifications"
                  }
                  className={`rounded p-1.5 transition hover:bg-gray-100 ${
                    notifPerm === "granted" ? "text-brand" : "text-gray-400 hover:text-gray-700"
                  }`}
                >
                  {notifPerm === "denied" ? <BellOff size={15} /> : <Bell size={15} />}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const next = !chatMuted;
                  setChatSoundMuted(next);
                  setChatMuted(next);
                  if (!next) playChatNotification();
                }}
                title={chatMuted ? "Chat notification sound muted" : "Chat notification sound on"}
                className={`rounded p-1.5 transition hover:bg-gray-100 ${
                  chatMuted ? "text-gray-400 hover:text-gray-700" : "text-brand"
                }`}
              >
                {chatMuted ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2 rounded-o bg-gray-100 px-2 py-1.5">
            <Search size={14} className="text-gray-400" />
            <input
              className="w-full border-0 bg-transparent text-sm outline-none"
              placeholder="Search people & groups…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </div>

        {/* Groups */}
        {(filteredGroups.length > 0 || canCreateGroups) && (
          <div className="border-b border-gray-200 bg-[#f6f8fc] px-2 py-2">
            <div className="flex items-center justify-between px-1 pb-1">
              <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-400">
                <Users size={12} /> Group chats
              </span>
              {canCreateGroups && (
                <button
                  onClick={() => setCreateOpen(true)}
                  title="Create a group"
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold text-brand hover:bg-white"
                >
                  <Plus size={13} /> New
                </button>
              )}
            </div>
            {filteredGroups.map((g) => {
              const active = g.id === selectedGroupId;
              return (
                <button
                  key={g.id}
                  onClick={() => openGroup(g.id)}
                  className={`flex w-full items-center gap-2.5 rounded-o px-2 py-2 text-left transition hover:bg-white ${
                    active ? "bg-white ring-1 ring-[#c9d9f4]" : ""
                  }`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                    <Users size={17} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-gray-900">{g.name}</div>
                    <div className="truncate text-xs text-gray-500">
                      {g.lastBody ? (
                        <>
                          {g.lastSender && <span className="text-gray-400">{g.lastSender}: </span>}
                          {g.lastBody}
                        </>
                      ) : (
                        `${g.memberCount} members`
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {g.lastAt && <span className="text-[11px] font-medium text-gray-400">{timeLabel(g.lastAt)}</span>}
                    {g.unread > 0 && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-white">
                        {g.unread}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
            {filteredGroups.length === 0 && (
              <div className="px-2 py-3 text-xs text-gray-400">
                No groups yet. Create one to chat with several people at once.
              </div>
            )}
          </div>
        )}

        {/* Broadcast */}
        {broadcastGroups.length > 0 && !q.trim() && (
          <div className="border-b border-gray-200 bg-[#f4f8fd] px-2 py-2">
            <div className="flex items-center gap-1.5 px-1 pb-1 text-[11px] font-bold uppercase tracking-wide text-gray-400">
              <Megaphone size={12} /> Broadcast to a team
            </div>
            {broadcastGroups.map((g) => {
              const active = broadcast?.id === g.id;
              return (
                <button
                  key={g.id}
                  onClick={() => openBroadcast(g)}
                  className={`flex w-full items-center gap-2.5 rounded-o px-2 py-2 text-left transition hover:bg-white ${
                    active ? "bg-white ring-1 ring-[#c9d9f4]" : ""
                  }`}
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand text-white">
                    <Megaphone size={16} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-bold text-gray-900">{g.label}</div>
                    <div className="flex items-center gap-1 text-xs text-gray-500">
                      <Users size={12} /> {g.memberCount} {g.memberCount === 1 ? "member" : "members"}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* People */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {filtered.map((c) => {
            const active = c.user.id === selectedId;
            return (
              <button
                key={c.user.id}
                onClick={() => openUser(c.user.id)}
                className={`flex w-full items-center gap-2.5 border-b border-gray-100 px-3 py-2.5 text-left transition hover:bg-[#eef3fc] ${
                  active ? "bg-[#e9eefb]" : ""
                }`}
              >
                <Avatar name={c.user.name} email={c.user.email} image={c.user.image} color={c.user.color} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-bold text-gray-900">{c.user.name}</span>
                    {c.user.role in ROLE_LABEL && <RoleBadge role={c.user.role as Role} size="xs" />}
                  </div>
                  <div className="truncate text-sm text-gray-500">
                    {c.lastBody ? (
                      <>
                        {c.lastFromMe && <span className="text-gray-400">You: </span>}
                        {c.lastBody}
                      </>
                    ) : (
                      <span className="text-gray-400">No messages yet</span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {c.lastAt && <span className="text-[11px] font-medium text-gray-400">{timeLabel(c.lastAt)}</span>}
                  {c.unread > 0 && (
                    <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1.5 text-[11px] font-bold text-white">
                      {c.unread}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && filteredGroups.length === 0 && (
            <div className="px-3 py-10 text-center text-sm font-medium text-gray-400">No matches.</div>
          )}
        </div>
      </aside>

      {/* main pane */}
      <section className="flex min-w-0 flex-1 flex-col bg-[#faf9ff]">
        {broadcast ? (
          <BroadcastComposer
            broadcast={broadcast}
            bDraft={bDraft}
            setBDraft={setBDraft}
            bSending={bSending}
            onSend={sendBroadcast}
          />
        ) : selectedGroup ? (
          <>
            <header className="flex items-center gap-2.5 border-b border-gray-200 bg-white px-4 py-3">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand/10 text-brand">
                <Users size={18} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-bold text-gray-900">{selectedGroup.name}</div>
                <div className="truncate text-xs font-medium text-gray-400">
                  {selectedGroup.memberCount} {selectedGroup.memberCount === 1 ? "member" : "members"}
                </div>
              </div>
              <button
                className="o-btn o-btn-ghost py-1"
                title="Group settings"
                onClick={openManage}
              >
                <Settings2 size={16} /> Manage
              </button>
            </header>

            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-2">
                {groupThread.map((m, i) => (
                  <GroupMessageBubble
                    key={m.id}
                    m={m}
                    showSender={!m.mine && groupThread[i - 1]?.senderId !== m.senderId}
                  />
                ))}

                {myUploads.map((u) => (
                  <UploadBubble key={u.id} u={u} />
                ))}

                {groupThread.length === 0 && myUploads.length === 0 && (
                  <div className="py-16 text-center text-sm font-medium text-gray-400">
                    No messages yet — say hello to the group.
                  </div>
                )}
              </div>
            </div>

            <Composer
              fileRef={fileRef}
              onPickFiles={onPickFiles}
              draft={gDraft}
              setDraft={setGDraft}
              onSend={sendGroup}
              sending={gSending}
              placeholder={`Message ${selectedGroup.name}…`}
            />
          </>
        ) : selected ? (
          <>
            <header className="flex items-center gap-2.5 border-b border-gray-200 bg-white px-4 py-3">
              <Avatar name={selected.user.name} email={selected.user.email} image={selected.user.image} color={selected.user.color} size={34} />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-gray-900">{selected.user.name}</span>
                  {selected.user.role in ROLE_LABEL && <RoleBadge role={selected.user.role as Role} size="xs" />}
                </div>
                <div className="truncate text-xs font-medium text-gray-400">
                  {peerTyping ? <span className="text-brand">typing…</span> : selected.user.email}
                </div>
              </div>
            </header>

            <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <div className="mx-auto flex w-full max-w-5xl flex-col gap-2">
                {thread.map((m) => (
                  <MessageBubble key={m.id} m={m} />
                ))}

                {myUploads.map((u) => (
                  <UploadBubble key={u.id} u={u} />
                ))}

                {peerTyping && (
                  <div className="flex justify-start">
                    <div className="flex items-center gap-1.5 rounded-2xl rounded-bl-sm border border-gray-200 bg-white px-3.5 py-3 shadow-sm">
                      <span className="dm-typing-dot" />
                      <span className="dm-typing-dot" />
                      <span className="dm-typing-dot" />
                    </div>
                  </div>
                )}

                {thread.length === 0 && myUploads.length === 0 && !peerTyping && (
                  <div className="py-16 text-center text-sm font-medium text-gray-400">
                    No messages yet — say hello to {selected.user.name}.
                  </div>
                )}
              </div>
            </div>

            <Composer
              fileRef={fileRef}
              onPickFiles={onPickFiles}
              draft={draft}
              setDraft={(v) => {
                setDraft(v);
                if (selectedId && v.trim()) pingTyping(selectedId);
              }}
              onSend={send}
              sending={sending}
              placeholder={`Message ${selected.user.name}…`}
            />
          </>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-gray-400">
            <MessagesSquare size={40} strokeWidth={1.5} />
            <div className="font-medium">Pick a person or group to start chatting</div>
          </div>
        )}
      </section>

      {/* create group dialog */}
      <Dialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="New group chat"
        size="md"
        footer={
          <>
            <button
              className="o-btn o-btn-primary"
              disabled={creating || !newName.trim() || newMembers.size === 0}
              onClick={submitCreateGroup}
            >
              <Users size={15} /> Create group
            </button>
            <button className="o-btn o-btn-ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
          </>
        }
      >
        <label className="o-label">Group name</label>
        <input
          className="o-input mt-1"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          placeholder="e.g. Mumbai Sales Floor"
          autoFocus
          maxLength={80}
        />
        <div className="mt-4 flex items-center justify-between">
          <span className="o-label">Members ({newMembers.size} selected)</span>
        </div>
        <div className="mt-1 flex items-center gap-2 rounded-o bg-gray-100 px-2 py-1.5">
          <Search size={14} className="text-gray-400" />
          <input
            className="w-full border-0 bg-transparent text-sm outline-none"
            placeholder="Search people…"
            value={memberQuery}
            onChange={(e) => setMemberQuery(e.target.value)}
          />
        </div>
        <div className="mt-2 max-h-64 overflow-y-auto rounded-o border border-gray-200">
          {memberPickList.map((c) => {
            const on = newMembers.has(c.user.id);
            return (
              <button
                key={c.user.id}
                onClick={() => toggleNewMember(c.user.id)}
                className="flex w-full items-center gap-2.5 border-b border-gray-100 px-3 py-2 text-left last:border-b-0 hover:bg-gray-50"
              >
                <Avatar name={c.user.name} email={c.user.email} image={c.user.image} color={c.user.color} size={30} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-gray-800">{c.user.name}</div>
                  <div className="truncate text-xs text-gray-400">{c.user.email}</div>
                </div>
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded border ${
                    on ? "border-brand bg-brand text-white" : "border-gray-300 text-transparent"
                  }`}
                >
                  <Check size={13} />
                </span>
              </button>
            );
          })}
          {memberPickList.length === 0 && (
            <div className="px-3 py-6 text-center text-sm text-gray-400">No people found.</div>
          )}
        </div>
      </Dialog>

      {/* manage group dialog */}
      <ManageGroupDialog
        open={manageOpen}
        onOpenChange={setManageOpen}
        detail={detail}
        meId={meId}
        conversations={conversations}
        onChanged={reloadDetail}
        onClosedGroup={() => {
          setManageOpen(false);
          setSelectedGroupId(null);
          poll();
        }}
      />
    </div>
  );
}

// --------------------------- shared sub-components ---------------------------

function Composer({
  fileRef,
  onPickFiles,
  draft,
  setDraft,
  onSend,
  sending,
  placeholder,
}: {
  fileRef: React.RefObject<HTMLInputElement>;
  onPickFiles: (list: FileList | null) => void;
  draft: string;
  setDraft: (v: string) => void;
  onSend: () => void;
  sending: boolean;
  placeholder: string;
}) {
  return (
    <div className="border-t border-gray-200 bg-white px-4 py-3">
      <div className="mx-auto flex w-full max-w-5xl items-end gap-2">
        <input ref={fileRef} type="file" multiple className="hidden" onChange={(e) => onPickFiles(e.target.files)} />
        <button
          type="button"
          title="Attach a file (up to 1 GB)"
          className="o-btn o-btn-ghost h-[42px] w-[42px] shrink-0 px-0"
          onClick={() => fileRef.current?.click()}
        >
          <Paperclip size={18} />
        </button>
        <textarea
          className="o-input max-h-40 min-h-[42px] flex-1 resize-none py-2"
          rows={1}
          placeholder={placeholder}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSend();
            }
          }}
        />
        <button className="o-btn o-btn-primary h-[42px]" disabled={sending || !draft.trim()} onClick={onSend}>
          <Send size={15} /> Send
        </button>
      </div>
      <div className="mx-auto mt-1 w-full max-w-5xl text-[11px] text-gray-400">Attachments up to 1 GB · any file type</div>
    </div>
  );
}

function BroadcastComposer({
  broadcast,
  bDraft,
  setBDraft,
  bSending,
  onSend,
}: {
  broadcast: BroadcastGroup;
  bDraft: string;
  setBDraft: (v: string) => void;
  bSending: boolean;
  onSend: () => void;
}) {
  return (
    <>
      <header className="flex items-center gap-2.5 border-b border-gray-200 bg-white px-4 py-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand text-white">
          <Megaphone size={18} />
        </span>
        <div className="min-w-0">
          <div className="font-bold text-gray-900">{broadcast.label}</div>
          <div className="text-xs font-medium text-gray-400">
            Combined message · {broadcast.memberCount} {broadcast.memberCount === 1 ? "recipient" : "recipients"}
          </div>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6">
        <div className="w-full max-w-xl">
          <div className="mb-3 flex items-start gap-2 rounded-o border border-[#c9d9f4] bg-[#eef3fc] px-3 py-2.5 text-sm text-gray-600">
            <Megaphone size={16} className="mt-0.5 shrink-0 text-brand" />
            <span>
              Your message is delivered to each member of <b>{broadcast.label}</b> as a private chat — they each get
              it individually and can reply to you one-to-one.
            </span>
          </div>
          <textarea
            className="o-input min-h-[160px] w-full resize-y py-2"
            placeholder={`Write a message to everyone in ${broadcast.label}…`}
            value={bDraft}
            onChange={(e) => setBDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                onSend();
              }
            }}
          />
          <div className="mt-2 flex items-center justify-between">
            <span className="text-[11px] text-gray-400">Press ⌘/Ctrl + Enter to send</span>
            <button className="o-btn o-btn-primary" disabled={bSending || !bDraft.trim()} onClick={onSend}>
              <Send size={15} /> Send to {broadcast.memberCount} {broadcast.memberCount === 1 ? "person" : "people"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function UploadBubble({ u }: { u: UploadRow }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[78%] rounded-2xl rounded-br-sm border border-gray-200 bg-white px-3 py-2 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#e9eefb] text-brand">
            <FileIcon size={18} />
          </span>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-gray-800">{u.name}</div>
            <div className="text-[11px] text-gray-400">
              {u.failed ? "Failed" : `Uploading… ${u.progress}%`} · {formatBytes(u.size)}
            </div>
          </div>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
          <div
            className={`h-full rounded-full transition-all ${u.failed ? "bg-red-400" : "bg-brand"}`}
            style={{ width: `${u.failed ? 100 : u.progress}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function MessageBubble({ m }: { m: ChatMessage }) {
  const hasFile = !!m.file;
  const mediaOnly = hasFile && !m.body.trim();
  return (
    <div className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[78%] overflow-hidden text-base shadow-sm ${
          hasFile
            ? `rounded-2xl border bg-white text-gray-800 ${m.mine ? "rounded-br-sm border-[#c9d9f4]" : "rounded-bl-sm border-gray-200"}`
            : m.mine
              ? "rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-white"
              : "rounded-2xl rounded-bl-sm border border-gray-200 bg-white px-3.5 py-2 text-gray-800"
        }`}
      >
        {hasFile && <Attachment url={`/api/messages/file/${m.id}`} file={m.file!} />}
        {!mediaOnly && (
          <div className={hasFile ? "px-3.5 pb-2 pt-1.5" : ""}>
            {m.body && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
            <div className={`mt-0.5 text-right text-[10px] ${m.mine && !hasFile ? "text-white/70" : "text-gray-400"}`}>
              {timeLabel(m.createdAt)}
            </div>
          </div>
        )}
        {mediaOnly && (
          <div className="px-3 pb-1.5 pt-1 text-right text-[10px] text-gray-400">{timeLabel(m.createdAt)}</div>
        )}
      </div>
    </div>
  );
}

function GroupMessageBubble({ m, showSender }: { m: GroupChatMessage; showSender: boolean }) {
  const hasFile = !!m.file;
  const mediaOnly = hasFile && !m.body.trim();
  return (
    <div className={`flex items-end gap-2 ${m.mine ? "justify-end" : "justify-start"}`}>
      {!m.mine && (
        <div className="w-7 shrink-0">
          {showSender && <Avatar name={m.senderName} image={m.senderImage} color={m.senderColor} size={28} />}
        </div>
      )}
      <div
        className={`max-w-[78%] overflow-hidden text-base shadow-sm ${
          hasFile
            ? `rounded-2xl border bg-white text-gray-800 ${m.mine ? "rounded-br-sm border-[#c9d9f4]" : "rounded-bl-sm border-gray-200"}`
            : m.mine
              ? "rounded-2xl rounded-br-sm bg-brand px-3.5 py-2 text-white"
              : "rounded-2xl rounded-bl-sm border border-gray-200 bg-white px-3.5 py-2 text-gray-800"
        }`}
      >
        {showSender && (
          <div className={`px-3.5 pt-1.5 text-[11px] font-bold text-brand ${hasFile ? "" : ""}`}>{m.senderName}</div>
        )}
        {hasFile && <Attachment url={`/api/messages/gfile/${m.id}`} file={m.file!} />}
        {!mediaOnly && (
          <div className={hasFile ? "px-3.5 pb-2 pt-1.5" : "px-3.5 pb-2 pt-0.5"}>
            {m.body && <div className="whitespace-pre-wrap break-words">{m.body}</div>}
            <div className={`mt-0.5 text-right text-[10px] ${m.mine && !hasFile ? "text-white/70" : "text-gray-400"}`}>
              {timeLabel(m.createdAt)}
            </div>
          </div>
        )}
        {mediaOnly && (
          <div className="px-3 pb-1.5 pt-1 text-right text-[10px] text-gray-400">{timeLabel(m.createdAt)}</div>
        )}
      </div>
    </div>
  );
}

function Attachment({ url, file }: { url: string; file: { name: string; type: string; size: number } }) {
  const type = file.type || "";
  if (type.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt={file.name} className="max-h-72 w-auto max-w-full object-contain" />
      </a>
    );
  }
  if (type.startsWith("video/")) {
    return <video src={url} controls className="max-h-72 w-full max-w-sm bg-black" />;
  }
  if (type.startsWith("audio/")) {
    return (
      <div className="px-3 pt-3">
        <audio src={url} controls className="w-64 max-w-full" />
      </div>
    );
  }
  return (
    <a href={`${url}?download=1`} className="flex items-center gap-2.5 px-3 pt-3 no-underline hover:bg-gray-50">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#e9eefb] text-brand">
        <FileIcon size={20} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-gray-800">{file.name}</div>
        <div className="text-[11px] text-gray-400">{formatBytes(file.size)}</div>
      </div>
      <Download size={16} className="shrink-0 text-gray-400" />
    </a>
  );
}

function ManageGroupDialog({
  open,
  onOpenChange,
  detail,
  meId,
  conversations,
  onChanged,
  onClosedGroup,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  detail: GroupDetail | null;
  meId: string;
  conversations: Conversation[];
  onChanged: () => void;
  onClosedGroup: () => void;
}) {
  const { toast } = useToast();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addQuery, setAddQuery] = useState("");
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const [busy, startTx] = useTransition();

  useEffect(() => {
    setName(detail?.name ?? "");
    setRenaming(false);
    setAddOpen(false);
    setAdding(new Set());
    setAddQuery("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id]);

  if (!detail) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange} title="Group settings" size="md">
        <div className="py-10 text-center text-sm text-gray-400">Loading…</div>
      </Dialog>
    );
  }

  const canAdmin = detail.isOwner;
  const memberIds = new Set(detail.members.map((m) => m.id));
  const candidates = conversations.filter(
    (c) =>
      !memberIds.has(c.user.id) &&
      (addQuery.trim()
        ? `${c.user.name} ${c.user.email}`.toLowerCase().includes(addQuery.trim().toLowerCase())
        : true)
  );

  function saveName() {
    const clean = name.trim();
    if (!clean) return;
    startTx(async () => {
      const res = await renameGroup(detail!.id, clean);
      if (!res.ok) return toast({ kind: "danger", title: "Rename failed", message: res.error });
      setRenaming(false);
      onChanged();
      toast({ title: "Group renamed" });
    });
  }
  function doAdd() {
    if (adding.size === 0) return;
    startTx(async () => {
      const res = await addGroupMembers(detail!.id, [...adding]);
      if (!res.ok) return toast({ kind: "danger", title: "Could not add", message: res.error });
      setAdding(new Set());
      setAddOpen(false);
      onChanged();
      toast({ title: `Added ${res.data?.added ?? 0}` });
    });
  }
  function doRemove(userId: string) {
    startTx(async () => {
      const res = await removeGroupMember(detail!.id, userId);
      if (!res.ok) return toast({ kind: "danger", title: "Could not remove", message: res.error });
      onChanged();
    });
  }
  function doLeave() {
    if (!confirm("Leave this group? You'll stop receiving its messages.")) return;
    startTx(async () => {
      const res = await leaveGroup(detail!.id);
      if (!res.ok) return toast({ kind: "danger", title: "Could not leave", message: res.error });
      toast({ title: "You left the group" });
      onClosedGroup();
    });
  }
  function doDelete() {
    if (!confirm("Delete this group for everyone? All its messages are removed. This cannot be undone.")) return;
    startTx(async () => {
      const res = await deleteGroup(detail!.id);
      if (!res.ok) return toast({ kind: "danger", title: "Could not delete", message: res.error });
      toast({ title: "Group deleted" });
      onClosedGroup();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Group settings" size="md">
      {/* name */}
      <div className="flex items-center gap-2">
        {renaming && canAdmin ? (
          <>
            <input className="o-input flex-1" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
            <button className="o-btn o-btn-primary" disabled={busy} onClick={saveName}>Save</button>
            <button className="o-btn o-btn-ghost" onClick={() => { setRenaming(false); setName(detail.name); }}>Cancel</button>
          </>
        ) : (
          <>
            <div className="flex-1 text-lg font-bold text-gray-900">{detail.name}</div>
            {canAdmin && (
              <button className="o-btn o-btn-ghost py-1" onClick={() => setRenaming(true)}>
                <Pencil size={14} /> Rename
              </button>
            )}
          </>
        )}
      </div>

      {/* members */}
      <div className="mt-5 flex items-center justify-between">
        <span className="o-label">Members ({detail.members.length})</span>
        {canAdmin && (
          <button className="o-btn o-btn-ghost py-1 text-brand" onClick={() => setAddOpen((v) => !v)}>
            <UserPlus size={14} /> Add people
          </button>
        )}
      </div>

      {addOpen && canAdmin && (
        <div className="mt-2 rounded-o border border-gray-200 p-2">
          <div className="flex items-center gap-2 rounded-o bg-gray-100 px-2 py-1.5">
            <Search size={14} className="text-gray-400" />
            <input
              className="w-full border-0 bg-transparent text-sm outline-none"
              placeholder="Search people to add…"
              value={addQuery}
              onChange={(e) => setAddQuery(e.target.value)}
            />
          </div>
          <div className="mt-2 max-h-44 overflow-y-auto">
            {candidates.map((c) => {
              const on = adding.has(c.user.id);
              return (
                <button
                  key={c.user.id}
                  onClick={() =>
                    setAdding((s) => {
                      const n = new Set(s);
                      n.has(c.user.id) ? n.delete(c.user.id) : n.add(c.user.id);
                      return n;
                    })
                  }
                  className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left hover:bg-gray-50"
                >
                  <Avatar name={c.user.name} email={c.user.email} image={c.user.image} color={c.user.color} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-800">{c.user.name}</span>
                  <span className={`flex h-5 w-5 items-center justify-center rounded border ${on ? "border-brand bg-brand text-white" : "border-gray-300 text-transparent"}`}>
                    <Check size={13} />
                  </span>
                </button>
              );
            })}
            {candidates.length === 0 && <div className="px-2 py-4 text-center text-sm text-gray-400">Everyone's already in.</div>}
          </div>
          <div className="mt-2 flex justify-end">
            <button className="o-btn o-btn-primary py-1" disabled={busy || adding.size === 0} onClick={doAdd}>
              Add {adding.size || ""}
            </button>
          </div>
        </div>
      )}

      <div className="mt-2 max-h-60 overflow-y-auto rounded-o border border-gray-200">
        {detail.members.map((m) => (
          <div key={m.id} className="flex items-center gap-2.5 border-b border-gray-100 px-3 py-2 last:border-b-0">
            <Avatar name={m.name} email={m.email} image={m.image} color={m.color} size={30} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-gray-800">
                {m.name} {m.id === meId && <span className="text-gray-400">(you)</span>}
              </div>
              <div className="truncate text-xs text-gray-400">{m.email}</div>
            </div>
            {m.isOwner ? (
              <span className="o-chip bg-brand/10 text-brand">Owner</span>
            ) : (
              canAdmin && (
                <button
                  className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-o-danger"
                  title="Remove from group"
                  disabled={busy}
                  onClick={() => doRemove(m.id)}
                >
                  <X size={16} />
                </button>
              )
            )}
          </div>
        ))}
      </div>

      {/* danger actions */}
      <div className="mt-5 flex items-center justify-between border-t border-gray-200 pt-4">
        <button className="o-btn o-btn-ghost text-o-danger" disabled={busy} onClick={doLeave}>
          <LogOut size={14} /> Leave group
        </button>
        {canAdmin && (
          <button className="o-btn o-btn-danger" disabled={busy} onClick={doDelete}>
            <Trash2 size={14} /> Delete group
          </button>
        )}
      </div>
    </Dialog>
  );
}
