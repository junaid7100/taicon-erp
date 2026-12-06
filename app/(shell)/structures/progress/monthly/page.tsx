"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface PerStructure { structureId: string; reference: string | null; status: string; statusLabel: string; entries: number }
interface DayRow { date: string; entries: number; complete: number }
interface Monthly {
  month: string; label: string; entries: number; notStarted: number;
  partiallyComplete: number; complete: number; structuresTouched: number;
  byDay: DayRow[]; perStructure: PerStructure[];
}

const statusBadge = (s?: string) =>
  s === "COMPLETE" ? "bg-green-100 text-green-800" : s === "PARTIALLY_COMPLETE" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600";

export default function MonthlyProgressPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<Monthly | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/structures/progress/monthly?month=${month}`).then((r) => r.json()).then((d) => {
      if (d.month) setData(d);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [month]);

  if (loading && !data) return <PageHeader title="Monthly progress" subtitle="Loading…" />;

  return (
    <div>
      <PageHeader title="Monthly progress" subtitle={`Progress entries for ${data?.label ?? month} — physical work only. Progress never changes money.`} />
      <div className="mb-4 flex items-end gap-3">
        <div><label className={labelCls}>Month</label><input className={inputCls} type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Card><div className="text-xs text-slate-500">Entries</div><div className="text-xl font-semibold">{data?.entries ?? 0}</div></Card>
        <Card><div className="text-xs text-slate-500">Structures active</div><div className="text-xl font-semibold">{data?.structuresTouched ?? 0}</div></Card>
        <Card><div className="text-xs text-slate-500">Not started</div><div className="text-xl font-semibold">{data?.notStarted ?? 0}</div></Card>
        <Card><div className="text-xs text-slate-500">Partially complete</div><div className="text-xl font-semibold">{data?.partiallyComplete ?? 0}</div></Card>
        <Card><div className="text-xs text-slate-500">Complete</div><div className="text-xl font-semibold">{data?.complete ?? 0}</div></Card>
      </div>
      <Card className="mb-4">
        <h2 className="mb-3 font-semibold">Structures touched this month</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Structure</th><th>Current status</th><th>Entries this month</th></tr></thead>
          <tbody>
            {(data?.perStructure || []).map((s) => (
              <tr key={s.structureId} className="border-t border-slate-100">
                <td className="py-2 font-medium">{s.reference}</td>
                <td><span className={`rounded px-2 py-0.5 text-xs ${statusBadge(s.status)}`}>{s.statusLabel}</span></td>
                <td>{s.entries}</td>
              </tr>
            ))}
            {(data?.perStructure || []).length === 0 && <tr><td colSpan={3} className="py-4 text-center text-slate-500">No progress entries this month.</td></tr>}
          </tbody>
        </table>
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">Daily progress</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Day</th><th>Entries</th><th>Marked complete</th></tr></thead>
          <tbody>
            {(data?.byDay || []).map((d) => (
              <tr key={d.date} className="border-t border-slate-100">
                <td className="py-2">{formatDateShort(d.date)}</td><td>{d.entries}</td><td>{d.complete}</td>
              </tr>
            ))}
            {(data?.byDay || []).length === 0 && <tr><td colSpan={3} className="py-4 text-center text-slate-500">No progress entries this month.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
