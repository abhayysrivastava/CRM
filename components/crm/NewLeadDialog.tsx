"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { createLead, checkDuplicates } from "@/app/actions/leads";
import { fx } from "@/lib/fx";
import { AlertTriangle } from "lucide-react";

type Dup = { id: string; name: string; institutionName: string };

export function NewLeadDialog({
  open,
  onOpenChange,
  stages,
  salespeople,
  canAssign = true,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  stages: { id: string; name: string }[];
  salespeople: { id: string; name: string | null; email: string }[];
  canAssign?: boolean;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [pending, start] = useTransition();
  const [dups, setDups] = useState<Dup[]>([]);
  const [form, setForm] = useState({
    name: "",
    institutionName: "",
    institutionType: "SCHOOL",
    contactName: "",
    email: "",
    phone: "",
    expectedRevenue: "",
    stageId: "",
    salespersonId: "",
  });

  function set<K extends keyof typeof form>(k: K, v: string) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  async function onBlurDup() {
    if (!form.email && !form.phone && !form.institutionName) return;
    const found = await checkDuplicates({
      email: form.email || undefined,
      phone: form.phone || undefined,
      institutionName: form.institutionName || undefined,
    });
    setDups(found);
  }

  function submit(openForm: boolean) {
    start(async () => {
      const res = await createLead({
        ...form,
        expectedRevenue: form.expectedRevenue ? Number(form.expectedRevenue) : 0,
        // default to the first stage of the pipeline currently in view
        stageId: form.stageId || stages[0]?.id || undefined,
        salespersonId: form.salespersonId || undefined,
        email: form.email || undefined,
      });
      if (!res.ok) {
        toast({ kind: "danger", title: "Could not create lead", message: res.error });
        return;
      }
      fx.create();
      toast({ title: "Lead created" });
      onOpenChange(false);
      if (openForm && res.data) router.push(`/crm/leads/${res.data.id}`);
      else router.refresh();
    });
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="New Lead"
      size="lg"
      footer={
        <>
          <button className="o-btn o-btn-primary" disabled={pending || !form.institutionName} onClick={() => submit(false)}>
            {pending ? "Saving…" : "Save"}
          </button>
          <button className="o-btn o-btn-secondary" disabled={pending || !form.institutionName} onClick={() => submit(true)}>
            Save & Edit
          </button>
          <button className="o-btn o-btn-ghost" onClick={() => onOpenChange(false)}>
            Discard
          </button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <Field label="Opportunity title">
          <input className="o-input" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. St. Xavier's – LMS rollout" />
        </Field>
        <Field label="Institution name" required>
          <input className="o-input" value={form.institutionName} onChange={(e) => set("institutionName", e.target.value)} onBlur={onBlurDup} />
        </Field>
        <Field label="Institution type">
          <select className="o-select" value={form.institutionType} onChange={(e) => set("institutionType", e.target.value)}>
            {["SCHOOL", "COLLEGE", "UNIVERSITY", "COACHING", "OTHER"].map((t) => (
              <option key={t} value={t}>{t[0] + t.slice(1).toLowerCase()}</option>
            ))}
          </select>
        </Field>
        <Field label="Contact name">
          <input className="o-input" value={form.contactName} onChange={(e) => set("contactName", e.target.value)} />
        </Field>
        <Field label="Email">
          <input className="o-input" type="email" value={form.email} onChange={(e) => set("email", e.target.value)} onBlur={onBlurDup} />
        </Field>
        <Field label="Phone">
          <input className="o-input" value={form.phone} onChange={(e) => set("phone", e.target.value)} onBlur={onBlurDup} />
        </Field>
        <Field label="Expected revenue (₹)">
          <input className="o-input" type="number" value={form.expectedRevenue} onChange={(e) => set("expectedRevenue", e.target.value)} />
        </Field>
        <Field label="Stage">
          <select className="o-select" value={form.stageId} onChange={(e) => set("stageId", e.target.value)}>
            <option value="">(first stage)</option>
            {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        {canAssign && (
          <Field label="Salesperson">
            <select className="o-select" value={form.salespersonId} onChange={(e) => set("salespersonId", e.target.value)}>
              <option value="">(me)</option>
              {salespeople.map((u) => <option key={u.id} value={u.id}>{u.name || u.email}</option>)}
            </select>
          </Field>
        )}
      </div>

      {dups.length > 0 && (
        <div className="mt-4 rounded-o border-l-4 bg-amber-50 p-3" style={{ borderLeftColor: "var(--o-warning)" }}>
          <div className="flex items-center gap-2 text-md font-medium text-gray-800">
            <AlertTriangle size={16} style={{ color: "var(--o-warning)" }} /> Possible duplicates
          </div>
          <ul className="mt-1 text-sm text-gray-600">
            {dups.map((d) => (
              <li key={d.id}>
                <a href={`/crm/leads/${d.id}`} className="text-brand-secondary hover:underline">
                  {d.name} — {d.institutionName}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="o-label">
        {label} {required && <span className="text-o-danger">*</span>}
      </span>
      {children}
    </label>
  );
}
