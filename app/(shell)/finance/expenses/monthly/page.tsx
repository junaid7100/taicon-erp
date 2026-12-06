"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, DailyTotalsChart } from "@/components/charts";
import { formatDateShort } from "@/lib/dates";

interface Summary {
  month: string; label: string; count: number; baseTotal: number; vatTotal: number; total: number;
  categories: number; avgPerExpense: number | null;
  byDay: { date: string; count: number; base: number; vat: number; total: number }[];
}
interface Option { id: string; name?: string; company_id?: string; label?: string }

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyExpensesPage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [taxType, setTaxType] = useState("");
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ month });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    if (categoryId) q.set("categoryId", categoryId);
    if (taxType) q.set("taxType", taxType);
    fetch(`/api/finance/expenses/monthly?${q}`).then((r) => r.json()).then((d) => setSummary(d.summary || null)).catch(() => {}).finally(() => setLoading(false));
  }, [month, companyId, projectId, categoryId, taxType]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setCompanyId(d.companies[0].id); }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
    fetch("/api/master-data?type=EXPENSE_CATEGORY").then((r) => r.json()).then((d) => setCategories(d.values || [])).catch(() => {});
  }, []);

  const monthLabel = `${MONTH_SHORT[Number(month.split("-")[1]) - 1] || ""} ${month.split("-")[0]}`;
  const companyProjects = projects.filter((p) => !companyId || p.company_id === companyId);

  return (
    <div>
      <PageHeader title="Monthly expenses" subtitle={`${monthLabel} · Net of VAT, VAT, total, categories, average per expense (spec §7.2).`}>
        <Link className={btnSecondary} href="/finance/expenses">Expenses</Link>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Expenses by day" subtitle="Selected month, SAR" empty={!summary || summary.byDay.length === 0}>
          <DailyTotalsChart data={(summary?.byDay || []).map((d) => ({ date: d.date, total: d.total }))} />
        </ChartCard>
      </div>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-5">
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
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              {companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Tax</label>
            <select className={inputCls} value={taxType} onChange={(e) => setTaxType(e.target.value)}>
              <option value="">VAT + Non-VAT</option>
              <option value="VAT">VAT only</option>
              <option value="NON_VAT">Non-VAT only</option>
            </select>
          </div>
        </div>
      </Card>

      {loading || !summary ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : (
        <div>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Card className="p-4"><p className="text-xs text-slate-500">Expenses</p><p className="text-2xl font-bold text-slate-900">{summary.count}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Net of VAT</p><p className="text-2xl font-bold text-slate-900">{sar(summary.baseTotal)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">VAT</p><p className="text-2xl font-bold text-slate-900">{sar(summary.vatTotal)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Total</p><p className="text-2xl font-bold text-slate-900">{sar(summary.total)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Categories</p><p className="text-2xl font-bold text-slate-900">{summary.categories}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Avg / expense</p><p className="text-2xl font-bold text-slate-900">{summary.avgPerExpense === null ? "—" : sar(summary.avgPerExpense)}</p></Card>
          </div>
          {summary.byDay.length === 0 ? (
            <Card className="p-6 text-sm text-slate-500">No expenses in {summary.label}.</Card>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Day</th><th className="px-4 py-3">Expenses</th><th className="px-4 py-3">Net of VAT</th>
                    <th className="px-4 py-3">VAT</th><th className="px-4 py-3">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {summary.byDay.map((d) => (
                    <tr key={d.date} className="border-b border-slate-100">
                      <td className="px-4 py-3">{formatDateShort(d.date)}</td>
                      <td className="px-4 py-3">{d.count}</td>
                      <td className="px-4 py-3">{sar(d.base)}</td>
                      <td className="px-4 py-3">{sar(d.vat)}</td>
                      <td className="px-4 py-3 font-medium">{sar(d.total)}</td>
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
