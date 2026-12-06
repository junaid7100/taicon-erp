"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader } from "@/components/ui";
import { formatRiyadh } from "@/lib/dates";

export default function MonthlyAuditPage() {
  const [month, setMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<{ summary: Record<string, number>; daily: { day: string; n: number }[]; byActor: Record<string, unknown>[]; recent: { id: string; created_at: string; action: string; summary: string; actor_name: string; record_type: string }[] } | null>(null);

  useEffect(() => {
    fetch(`/api/audit/monthly?month=${month}`).then((r) => r.json()).then(setData).catch(() => {});
  }, [month]);

  const s = data?.summary || { events: 0, actors: 0, approvals: 0, rejections: 0, recordTypes: 0 };
  return (
    <div>
      <PageHeader title="Monthly audit" subtitle={`${month} · audit activity for the month`} />
      <div className="mb-4 flex gap-2">
        <input type="month" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>
      <div className="mb-5 grid grid-cols-2 gap-4 lg:grid-cols-5">
        {[
          ["Events", s.events], ["Actors", s.actors], ["Approvals", s.approvals], ["Rejections", s.rejections], ["Record types", s.recordTypes],
        ].map(([label, value]) => (
          <Card key={label as string} className="p-4">
            <div className="text-xs uppercase tracking-wide text-slate-400">{label}</div>
            <div className="mt-1 text-2xl font-bold">{value}</div>
          </Card>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold">Daily event volume</h2>
          {(data?.daily || []).length === 0 ? <p className="mt-2 text-sm text-slate-400">No audit events in {month}.</p> : (
            <ul className="mt-3 space-y-1 text-sm">
              {data!.daily.map((d) => <li key={d.day} className="flex justify-between"><span>Day {d.day}</span><span>{d.n} events</span></li>)}
            </ul>
          )}
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold">By actor</h2>
          {(data?.byActor || []).length === 0 ? <p className="mt-2 text-sm text-slate-400">No actors in {month}.</p> : (
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-xs uppercase text-slate-400"><th>Actor</th><th>Events</th><th>Approvals</th><th>Rejections</th></tr></thead>
              <tbody>
                {data!.byActor.map((a, i) => (
                  <tr key={i} className="border-t"><td className="py-2 font-medium">{String(a.actor_name)}</td><td className="py-2">{String(a.events)}</td><td className="py-2">{String(a.approvals)}</td><td className="py-2">{String(a.rejections)}</td></tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card className="mt-4 p-5">
        <h2 className="font-semibold">Recent events</h2>
        {(data?.recent || []).length === 0 ? <p className="mt-2 text-sm text-slate-400">No recent events.</p> : (
          <ul className="mt-3 space-y-2 text-sm">
            {data!.recent.map((e) => <li key={e.id} className="flex justify-between gap-2"><span>{e.summary}</span><span className="shrink-0 text-xs text-slate-400">{formatRiyadh(e.created_at)}</span></li>)}
          </ul>
        )}
      </Card>
    </div>
  );
}
