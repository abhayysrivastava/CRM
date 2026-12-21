"use client";

import { useEffect, useState } from "react";
import { Mail, PhoneCall, Users } from "lucide-react";
import type { MetricsPeriod, PersonalMetrics } from "@/lib/queries/personalMetrics";

const PERIODS: { key: MetricsPeriod; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "all", label: "All Time" },
];

export function PersonalMetricsWidget({
  initialMetrics,
  currentUserId,
  teamMembers,
}: {
  initialMetrics: PersonalMetrics;
  currentUserId: string;
  teamMembers?: { id: string; name: string | null; email: string }[];
}) {
  const [period, setPeriod] = useState<MetricsPeriod>(initialMetrics.period);
  const [selectedUserId, setSelectedUserId] = useState<string>(initialMetrics.userId);
  const [metrics, setMetrics] = useState<PersonalMetrics>(initialMetrics);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setMetrics(initialMetrics);
  }, [initialMetrics]);

  async function refresh(nextPeriod: MetricsPeriod, nextUserId: string) {
    setPeriod(nextPeriod);
    setSelectedUserId(nextUserId);
    setLoading(true);
    try {
      const qs = new URLSearchParams({ period: nextPeriod });
      if (nextUserId !== currentUserId) qs.set("userId", nextUserId);
      const res = await fetch(`/api/metrics/me?${qs.toString()}`, { cache: "no-store" });
      if (res.ok) {
        const data = await res.json();
        if (data.metrics) setMetrics(data.metrics);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mb-4 rounded-xl border border-[#d5e1f2] bg-white p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold text-gray-800">My Activity Metrics</span>
          {loading && <span className="text-xs text-gray-400">Updating…</span>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {teamMembers && teamMembers.length > 0 && (
            <label className="flex items-center gap-1 rounded border border-gray-200 bg-gray-50 px-2 py-1 text-xs text-gray-600">
              <Users size={12} className="text-gray-400" />
              <select
                aria-label="Filter metrics by team member"
                className="bg-transparent text-xs font-medium text-gray-700 outline-none"
                value={selectedUserId}
                onChange={(e) => refresh(period, e.target.value)}
              >
                <option value={currentUserId}>My Activity</option>
                {teamMembers
                  .filter((u) => u.id !== currentUserId)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.name || u.email}
                    </option>
                  ))}
              </select>
            </label>
          )}

          <div className="inline-flex rounded-o border border-gray-200 bg-gray-50 p-0.5">
            {PERIODS.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => refresh(p.key, selectedUserId)}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition ${
                  period === p.key
                    ? "bg-brand text-white shadow-sm"
                    : "text-gray-600 hover:bg-white hover:text-gray-900"
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex items-center gap-3 rounded-lg border border-sky-100 bg-sky-50/50 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-sky-100 text-sky-600">
            <PhoneCall size={18} />
          </span>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Call Count</div>
            <div className="text-2xl font-extrabold text-slate-900">{metrics.callsTotal}</div>
            <div className="text-xs text-slate-500">{metrics.callsConnected} connected call(s)</div>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-emerald-100 bg-emerald-50/50 p-3.5">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
            <Mail size={18} />
          </span>
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Connected Emails Count
            </div>
            <div className="text-2xl font-extrabold text-slate-900">{metrics.emailsConnected}</div>
            <div className="text-xs text-slate-500">
              {metrics.emailsSent} sent · {metrics.emailsReceived} received
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
