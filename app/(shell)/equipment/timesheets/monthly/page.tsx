"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { CHART, ChartCard, DonutChart } from "@/components/charts";

interface Row {
  equipmentId: string; equipmentCode: string | null; registrationNo: string | null;
  ownership: string; rateBasis: string; usedDays: number; idleDays: number; downDays: number;
  offHireDays: number; billableDays: number; utilisation: number | null; baseAmount: number;
  vatAmount: number; totalAmount: number; effectiveCostPerUsedDay: number | null; idleExpense: number;
}
interface Summary {
  monthLabel: string; equipment: number; rented: number; owned: number; usedDays: number;
  idleDays: number; downDays: number; offHireDays: number; billableDays: number;
  utilisation: number | null; baseTotal: number; vatTotal: number; total: number; idleExpenseTotal: number;
}

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyTimesheetsPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [month, setMonth] = useState("2026-12");
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    fetch(`/api/equipment/timesheets/monthly?month=${month}`).then((r) => r.json()).then((d) => {
      setRows(d.timesheets || []);
      setSummary(d.summary || null);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month]);

  return (
    <div>
      <PageHeader title="Monthly timesheets" subtitle={`Assets, used/idle days, rent total and utilisation for ${summary?.monthLabel || month} (spec §10.1 — effective cost per used day).`}>
        <Link className={btnSecondary} href="/equipment/timesheets">Timesheets</Link>
        <Link className={btnSecondary} href="/equipment/attendance/monthly">Monthly attendance</Link>
      </PageHeader>

      {summary && (
        <div className="mb-5">
          <ChartCard title="Fleet days in month" subtitle={summary.monthLabel} empty={summary.usedDays + summary.idleDays + summary.downDays === 0}>
            <DonutChart
              centerLabel="days"
              data={[
                { name: "Used", value: summary.usedDays, color: CHART.teal },
                { name: "Idle", value: summary.idleDays, color: CHART.amber },
                { name: "Down", value: summary.downDays, color: CHART.redLight },
              ]}
            />
          </ChartCard>
        </div>
      )}

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Month</label><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        </div>
      </Card>

      {summary && (
        <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Card className="p-4"><p className="text-xs text-slate-500">Equipment (rented / owned)</p><p className="text-2xl font-bold text-slate-900">{summary.equipment} ({summary.rented} / {summary.owned})</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Used / Idle days</p><p className="text-2xl font-bold text-slate-900">{summary.usedDays} / {summary.idleDays}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Rent total (non-VAT)</p><p className="text-2xl font-bold text-slate-900">{sar(summary.baseTotal)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Utilisation</p><p className="text-2xl font-bold text-slate-900">{summary.utilisation === null ? "—" : `${summary.utilisation.toFixed(2)}%`}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">VAT</p><p className="text-2xl font-bold text-slate-900">{sar(summary.vatTotal)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Total (with VAT)</p><p className="text-2xl font-bold text-slate-900">{sar(summary.total)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Idle expense (owned)</p><p className="text-2xl font-bold text-slate-900">{sar(summary.idleExpenseTotal)}</p></Card>
          <Card className="p-4"><p className="text-xs text-slate-500">Billable days</p><p className="text-2xl font-bold text-slate-900">{summary.billableDays}</p></Card>
        </div>
      )}

      <Card className="mb-5 p-4">
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-slate-500">No equipment registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Equipment</th><th className="py-2 pr-3">Used</th><th className="py-2 pr-3">Idle</th>
                <th className="py-2 pr-3">Down</th><th className="py-2 pr-3">Utilisation</th>
                <th className="py-2 pr-3">Effective / used day</th><th className="py-2 pr-3">Base (non-VAT)</th>
                <th className="py-2 pr-3">Total</th><th className="py-2">Idle expense</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.equipmentId} className="border-t border-slate-100">
                    <td className="py-2 pr-3 font-medium">{r.equipmentCode}<br /><span className="text-xs font-normal text-slate-500">{r.registrationNo || "—"} · {r.ownership === "RENTAL" ? "Rental" : "Owned"}</span></td>
                    <td className="py-2 pr-3">{r.usedDays}</td>
                    <td className="py-2 pr-3">{r.idleDays}</td>
                    <td className="py-2 pr-3">{r.downDays}</td>
                    <td className="py-2 pr-3">{r.utilisation === null ? "—" : `${r.utilisation.toFixed(2)}%`}</td>
                    <td className="py-2 pr-3">{r.ownership === "RENTAL" ? sar(r.effectiveCostPerUsedDay) : "—"}</td>
                    <td className="py-2 pr-3">{sar(r.baseAmount)}</td>
                    <td className="py-2 pr-3 font-medium">{sar(r.totalAmount)}</td>
                    <td className="py-2">{r.idleExpense > 0 ? sar(r.idleExpense) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
