"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface DayRow { date: string; claims: number; amount: number }
interface Monthly {
  month: string; label: string; claims: number; totalAmount: number;
  structuresPaid: number; byDay: DayRow[];
}

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyClaimsPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [data, setData] = useState<Monthly | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/structures/claims/monthly?month=${month}`).then((r) => r.json()).then((d) => {
      if (d.month) setData(d);
    }).catch(() => {}).finally(() => setLoading(false));
  }, [month]);

  if (loading && !data) return <PageHeader title="Monthly claims" subtitle="Loading…" />;

  return (
    <div>
      <PageHeader title="Monthly claims" subtitle={`Payments received in ${data?.label ?? month} — project revenue. Claims never change physical progress.`} />
      <div className="mb-4 flex items-end gap-3">
        <div><label className={labelCls}>Month</label><input className={inputCls} type="month" value={month} onChange={(e) => setMonth(e.target.value)} /></div>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Card><div className="text-xs text-slate-500">Claims received</div><div className="text-xl font-semibold">{data?.claims ?? 0}</div></Card>
        <Card><div className="text-xs text-slate-500">Total received (revenue)</div><div className="text-xl font-semibold">{sar(data?.totalAmount ?? 0)}</div></Card>
        <Card><div className="text-xs text-slate-500">Structures paid</div><div className="text-xl font-semibold">{data?.structuresPaid ?? 0}</div></Card>
      </div>
      <Card>
        <h2 className="mb-3 font-semibold">Daily claims</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Day</th><th>Claims</th><th>Amount received</th></tr></thead>
          <tbody>
            {(data?.byDay || []).map((d) => (
              <tr key={d.date} className="border-t border-slate-100">
                <td className="py-2">{formatDateShort(d.date)}</td><td>{d.claims}</td><td>{sar(d.amount)}</td>
              </tr>
            ))}
            {(data?.byDay || []).length === 0 && <tr><td colSpan={3} className="py-4 text-center text-slate-500">No claims received this month.</td></tr>}
          </tbody>
        </table>
        <p className="mt-3 text-xs text-slate-500">Claims are project revenue for Chunk 7 (read from the claims register, once). They are not progress — the Progress pages are the only place physical status changes.</p>
      </Card>
    </div>
  );
}
