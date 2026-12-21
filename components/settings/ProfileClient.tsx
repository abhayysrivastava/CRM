"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Camera, Trash2, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { useToast } from "@/components/ui/toast";
import { Hl } from "@/components/brand/Highlight";
import { setProfilePicture, removeProfilePicture } from "@/app/actions/account";
import { PersonalMetricsWidget } from "@/components/crm/PersonalMetricsWidget";
import type { PersonalMetrics } from "@/lib/queries/personalMetrics";

const MAX_BYTES = 8 * 1024 * 1024; // 8 MiB

async function presignAvatar(file: File): Promise<{ key: string; uploadUrl: string; contentType: string }> {
  const res = await fetch("/api/avatar/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fileName: file.name, fileType: file.type, size: file.size }),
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

function putFile(uploadUrl: string, file: File, contentType: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", uploadUrl);
    xhr.setRequestHeader("Content-Type", contentType || file.type || "application/octet-stream");
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}).`));
    xhr.onerror = () => reject(new Error("Network error during upload."));
    xhr.send(file);
  });
}

export function ProfileClient({
  userId,
  name,
  email,
  image,
  color,
  initialMetrics,
}: {
  userId: string;
  name: string | null;
  email: string;
  image: string | null;
  color: number;
  initialMetrics: PersonalMetrics;
}) {
  const { toast } = useToast();
  const router = useRouter();
  const { update } = useSession();
  const fileRef = useRef<HTMLInputElement>(null);
  const [current, setCurrent] = useState<string | null>(image);
  const [busy, setBusy] = useState(false);
  const [removing, startRemove] = useTransition();

  async function onPick(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast({ kind: "danger", title: "Not an image", message: "Please choose an image file." });
      return;
    }
    if (file.size > MAX_BYTES) {
      toast({ kind: "danger", title: "Image too large", message: "Please choose an image under 8 MB." });
      return;
    }
    setBusy(true);
    try {
      const pre = await presignAvatar(file);
      await putFile(pre.uploadUrl, file, pre.contentType);
      const res = await setProfilePicture({ key: pre.key, fileType: file.type || "image/*" });
      if (!res.ok) throw new Error(res.error);
      // cache-bust so the <img> reloads immediately
      setCurrent(`${res.data!.image}?v=${Date.now()}`);
      await update(); // refresh the JWT so the navbar avatar updates too
      router.refresh();
      toast({ title: "Profile picture updated" });
    } catch (err) {
      toast({ kind: "danger", title: "Upload failed", message: (err as Error).message });
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  function remove() {
    startRemove(async () => {
      const res = await removeProfilePicture();
      if (!res.ok) {
        toast({ kind: "danger", title: "Could not remove", message: res.error });
        return;
      }
      setCurrent(null);
      await update();
      router.refresh();
      toast({ title: "Profile picture removed" });
    });
  }

  return (
    <div className="mx-auto w-full max-w-2xl p-6">
      <h1 className="mb-4 text-xl font-bold tracking-tight text-gray-900">
        My <Hl>Profile</Hl>
      </h1>

      <div className="o-card p-5">
        <div className="mb-4 flex items-center gap-2 text-md font-semibold text-gray-700">
          <Camera size={18} className="text-brand" /> Profile picture
        </div>

        <div className="flex items-center gap-5">
          <div className="relative">
            <Avatar name={name} email={email} image={current} color={color} size={84} />
            {busy && (
              <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/40 text-white">
                <Loader2 size={22} className="animate-spin" />
              </span>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <div className="font-semibold text-gray-900">{name || email}</div>
            <div className="text-sm text-gray-500">{email}</div>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                ref={fileRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => onPick(e.target.files?.[0])}
              />
              <button className="o-btn o-btn-primary" disabled={busy} onClick={() => fileRef.current?.click()}>
                <Camera size={14} /> {current ? "Change photo" : "Upload photo"}
              </button>
              {current && (
                <button className="o-btn o-btn-ghost text-o-danger" disabled={removing || busy} onClick={remove}>
                  <Trash2 size={14} /> Remove
                </button>
              )}
            </div>
          </div>
        </div>

        <p className="mt-4 text-sm text-gray-400">
          JPG, PNG, GIF or WebP up to 8 MB. Your photo is visible to everyone in the CRM — on chat,
          the pipeline and reports.
        </p>
      </div>

      <div className="mt-4">
        <PersonalMetricsWidget initialMetrics={initialMetrics} currentUserId={userId} />
      </div>
    </div>
  );
}
