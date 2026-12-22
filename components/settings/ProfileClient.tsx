"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { Camera, Trash2, Loader2 } from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
import { useToast } from "@/components/ui/toast";
import { Hl } from "@/components/brand/Highlight";
import { removeProfilePicture } from "@/app/actions/account";
import { PersonalMetricsWidget } from "@/components/crm/PersonalMetricsWidget";
import type { PersonalMetrics } from "@/lib/queries/personalMetrics";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MiB
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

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

  useEffect(() => {
    setCurrent(image);
  }, [image]);

  async function onPick(file: File | undefined) {
    if (!file) return;

    const mime = (file.type || "").toLowerCase();
    const extOk = /\.(jpe?g|png|webp)$/i.test(file.name);
    if (!ALLOWED_TYPES.has(mime) && !extOk) {
      toast({
        kind: "danger",
        title: "Unsupported file type",
        message: "Please choose a JPEG, PNG, or WebP image.",
      });
      if (fileRef.current) fileRef.current.value = "";
      return;
    }

    if (file.size > MAX_BYTES) {
      toast({
        kind: "danger",
        title: "Image too large",
        message: "Please choose an image up to 5 MB.",
      });
      if (fileRef.current) fileRef.current.value = "";
      return;
    }

    setBusy(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      // Do NOT set Content-Type manually so the browser sets the multipart boundary automatically.
      const res = await fetch("/api/avatar/upload", {
        method: "POST",
        body: formData,
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        image?: string;
        error?: string;
      };

      if (!res.ok || !data.image) {
        throw new Error(data.error || `Upload failed (HTTP ${res.status}).`);
      }

      setCurrent(data.image);
      await update({ image: data.image });
      router.refresh();
      toast({ title: "Profile picture updated" });
    } catch (err) {
      toast({
        kind: "danger",
        title: "Upload failed",
        message: (err as Error).message || "Could not upload profile picture.",
      });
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
      await update({ image: null });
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
                accept="image/jpeg,image/png,image/webp"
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
          JPEG, PNG, or WebP up to 5 MB. Your photo updates immediately across the CRM — in the navbar,
          chat, pipeline, and leads.
        </p>
      </div>

      <div className="mt-4">
        <PersonalMetricsWidget initialMetrics={initialMetrics} currentUserId={userId} />
      </div>
    </div>
  );
}
