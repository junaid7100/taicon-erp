"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Run { id: string; company_id: string; company_name: string | null; month: number; year: number; monthLabel: string; status: string; line_count: number; total_base: number; total_net: number }

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyPayrollPage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch("/api/finance/payroll/runs").then((r) => r.json()).then((d) => {
      const [y, m] = month.split("-").map(Number);
      setRuns((d.runs || []).filter((r: Run) => r.year === y && r.month === m));
    }).catch(() => {}).finally(() => setLoading(false));
  }, [month]);

  const monthLabel = `${MONTH_SHORT[Number(month.split("-")[1]) - 1] || ""} ${month.split("-")[0]}`;
  const totalEmployees = runs.reduce((s, r) => s + r.line_count, 0);
  const totalBase = runs.reduce((s, r) => s + r.total_base, 0);
  const totalNet = runs.reduce((s, r) => s + r.total_net, 0);

  return (
    <div>
      <PageHeader title="Monthly payroll runs" subtitle={`${monthLabel} · payroll runs, employee-runs, gross, net paid (spec §6).`}>
        <Link className={btnSecondary} href="/finance/payroll">Payroll</Link>
      </PageHeader>

      <Card className="mb-5 p-4">
        <label className={labelCls}>Month</label>
        <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([
          ["Payroll runs", runs.length], ["Employee-runs", totalEmployees],
          ["Gross (total base)", totalBase], ["Net paid", totalNet],
        ] as [string, number][]).map(([label, n]) => (
          <Card key={label} className="p-4">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-2xl font-bold text-slate-900">{label.startsWith("Gross") || label.startsWith("Net") ? sar(n) : n}</p>
          </Card>
        ))}
      </div>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading monthly payroll…</Card>
      ) : runs.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No payroll runs in {monthLabel}. Start one from the Payroll page.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Month</th><th className="px-4 py-3">Company</th><th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Employees</th><th className="px-4 py-3">Gross</th><th className="px-4 py-3">Net</th><th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-slate-100">
                  <td className="px-4 py-3 font-medium">{r.monthLabel}</td>
                  <td className="px-4 py-3">{r.company_name}</td>
                  <td className="px-4 py-3">{r.status}</td>
                  <td className="px-4 py-3">{r.line_count}</td>
                  <td className="px-4 py-3">{sar(r.total_base)}</td>
                  <td className="px-4 py-3 font-medium">{sar(r.total_net)}</td>
                  <td className="px-4 py-3"><Link className={btnSecondary} href="/finance/payroll">Open</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
