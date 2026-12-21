"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@/components/ui/dialog";
import { RichText } from "@/components/ui/RichText";
import { useToast } from "@/components/ui/toast";
import { sendEmail } from "@/app/actions/chatter";

type Template = { id: string; name: string; subject: string; bodyHtml: string };

export function SendEmailDialog({
  leadId,
  lead,
  templates,
  open,
  onOpenChange,
}: {
  leadId: string;
  lead: Record<string, string | null | undefined>;
  templates: Template[];
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [to, setTo] = useState(lead.email || "");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("<p></p>");

  function render(tpl: string) {
    return tpl
      .replace(/\{\{\s*lead\.(\w+)\s*\}\}/g, (_m, k: string) => lead[k] ?? "")
      .replace(/\{\{\s*lead_(\w+)\s*\}\}/g, (_m, k: string) => {
        if (k === "name") return lead.name || lead.contactName || lead.institutionName || "";
        return lead[k] ?? "";
      });
  }

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setSubject(render(t.subject));
    setBody(render(t.bodyHtml));
  }

  function submit() {
    start(async () => {
      const res = await sendEmail({
        leadId,
        to: to.split(",").map((s) => s.trim()).filter(Boolean),
        cc: cc.split(",").map((s) => s.trim()).filter(Boolean),
        subject,
        html: body,
      });
      if (!res.ok) {
        toast({ kind: res.code === "GOOGLE" ? "warning" : "danger", title: "Could not send", message: res.error });
        return;
      }
      toast({ title: "Email sent" });
      onOpenChange(false);
      setBody("<p></p>");
      setSubject("");
      router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Send Message"
      size="lg"
      footer={
        <>
          <button className="o-btn o-btn-primary" disabled={pending || !to || !subject} onClick={submit}>
            {pending ? "Sending…" : "Send"}
          </button>
          <button className="o-btn o-btn-ghost" onClick={() => onOpenChange(false)}>Discard</button>
          {templates.length > 0 && (
            <select className="o-select ml-auto w-48" defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
              <option value="">Load template…</option>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-2">
        <label className="flex items-center gap-2">
          <span className="o-label w-14">To</span>
          <input className="o-input" value={to} onChange={(e) => setTo(e.target.value)} placeholder="recipient@example.com" />
        </label>
        <label className="flex items-center gap-2">
          <span className="o-label w-14">Cc</span>
          <input className="o-input" value={cc} onChange={(e) => setCc(e.target.value)} />
        </label>
        <label className="flex items-center gap-2">
          <span className="o-label w-14">Subject</span>
          <input className="o-input" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </label>
        <RichText value={body} onChange={setBody} minHeight={160} placeholder="Write your email…" />
        <p className="text-sm text-gray-400">Sent from your own Gmail. Replies sync back into the chatter.</p>
      </div>
    </Dialog>
  );
}
