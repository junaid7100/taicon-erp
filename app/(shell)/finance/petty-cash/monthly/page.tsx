"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Summary {
  month: string; label: string; allocations: number; allocated: number; spent: number;
  balanceHeld: number; utilisation: number | null;
  byDay: { date: string; allocated: number; expenses: number; advances: number; spent: number }[];
}
interface Option { id: string; name?: string }

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyPettyCashPage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [companyId, setCompanyId] = useState("");
  const [companies, setCompanies] = useState<Option[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ month });
    if (companyId) q.set("companyId", companyId);
    fetch(`/api/finance/petty-cash/monthly?${q}`).then((r) => r.json()).then((d) => setSummary(d.summary || null)).catch(() => {}).finally(() => setLoading(false));
  }, [month, companyId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setCompanyId(d.companies[0].id); }).catch(() => {});
  }, []);

  const monthLabel = `${MONTH_SHORT[Number(month.split("-")[1]) - 1] || ""} ${month.split("-")[0]}`;

  return (
    <div>
      <PageHeader title="Monthly petty cash" subtitle={`${monthLabel} · Allocations, allocated, spent, balance held, utilisation (spec §7.1).`}>
        <Link className={btnSecondary} href="/finance/petty-cash">Petty cash</Link>
      </PageHeader>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-2">
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {loading || !summary ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : (
        <div>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
            <Card className="p-4"><p className="text-xs text-slate-500">Allocations</p><p className="text-2xl font-bold text-slate-900">{summary.allocations}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Allocated</p><p className="text-2xl font-bold text-slate-900">{sar(summary.allocated)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Spent</p><p className="text-2xl font-bold text-slate-900">{sar(summary.spent)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Balance held</p><p className="text-2xl font-bold text-slate-900">{sar(summary.balanceHeld)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Utilisation</p><p className="text-2xl font-bold text-slate-900">{summary.utilisation === null ? "—" : `${summary.utilisation}%`}</p></Card>
          </div>
          {summary.byDay.length === 0 ? (
            <Card className="p-6 text-sm text-slate-500">No petty-cash movement in {summary.label}.</Card>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Day</th><th className="px-4 py-3">Allocated</th><th className="px-4 py-3">Expenses</th>
                    <th className="px-4 py-3">Advances</th><th className="px-4 py-3">Spent</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.byDay.map((d) => (
                    <tr key={d.date} className="border-b border-slate-100">
                      <td className="px-4 py-3">{formatDateShort(d.date)}</td>
                      <td className="px-4 py-3">{sar(d.allocated)}</td>
                      <td className="px-4 py-3">{sar(d.expenses)}</td>
                      <td className="px-4 py-3">{sar(d.advances)}</td>
                      <td className="px-4 py-3 font-medium">{sar(d.spent)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
