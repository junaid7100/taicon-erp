"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, HBarChart } from "@/components/charts";

interface ProjectPnlRow {
  projectId: string | null; projectName: string; companyId: string; companyName: string | null;
  revenue: { claims: number; externalRentalIncome: number; manualOther: number; total: number };
  costs: { payroll: number; externalRental: number; ownedInternalCost: number; pettyCash: number; direct: number; inventory: number; manualOther: number; total: number };
  result: number;
}
interface CompanyPnlRow {
  companyId: string; companyName: string; projects: ProjectPnlRow[];
  revenue: number; costs: number; projectResult: number; ganda: number; result: number;
}
interface Option { id: string; name: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function CompanyPnlPage() {
  const [from, setFrom] = useState("2026-12-01");
  const [to, setTo] = useState("2026-12-31");
  const [companyId, setCompanyId] = useState("");
  const [companies, setCompanies] = useState<CompanyPnlRow[]>([]);
  const [totals, setTotals] = useState({ revenue: 0, costs: 0, projectResult: 0, ganda: 0, result: 0 });
  const [companyOptions, setCompanyOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    fetch(`/api/reports/company-pnl?${q}`).then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      setTotals(d.totals || { revenue: 0, costs: 0, projectResult: 0, ganda: 0, result: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to, companyId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => setCompanyOptions(d.companies || [])).catch(() => {});
  }, []);

  const exportHref = (format: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    return `/api/exports/ledger?format=${format}&kind=company-pnl&${q}`;
  };

  return (
    <div>
      <PageHeader title="Company P&L" subtitle="Company Profit/Loss = Sum of that company's Project P&L − Company G&A (spec §14.2). G&A is never charged to a project; it is subtracted here, at company level.">
        <Link className={btnSecondary} href="/reports/consolidated">Consolidated</Link>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Revenue vs costs by company" subtitle="Selected period, SAR" empty={companies.length === 0}>
          <HBarChart money data={companies.map((c) => ({ label: c.companyName, a: c.revenue, b: c.costs, aLabel: "Revenue", bLabel: "Costs" }))} />
        </ChartCard>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        <span className="flex gap-2">
          <a className={btnSecondary} href={exportHref("csv")}>Export CSV</a>
          <a className={btnSecondary} href={exportHref("xlsx")}>Export Excel</a>
          <a className={btnSecondary} href={exportHref("pdf")}>Export PDF</a>
        </span>
      </div>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>From</label><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={labelCls}>To</label><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">All companies</option>
              {companyOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-slate-500">Total project revenue</p><p className="text-2xl font-bold text-teal-700">{sar(totals.revenue)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Total project costs</p><p className="text-2xl font-bold text-red-700">{sar(totals.costs)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Project result − G&A</p><p className="text-2xl font-bold text-slate-900">{sar(totals.projectResult)} − {sar(totals.ganda)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Company result</p><p className={`text-2xl font-bold ${totals.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{totals.result >= 0 ? "+" : "−"}{sar(Math.abs(totals.result))}</p></Card>
          </div>

          <Card className="mb-5 overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Company</th><th className="px-4 py-3 text-right">Project revenue</th><th className="px-4 py-3 text-right">Project costs</th>
                  <th className="px-4 py-3 text-right">Project result</th><th className="px-4 py-3 text-right">G&A</th><th className="px-4 py-3 text-right">Company result</th>
                </tr>
              </thead>
              <tbody>
                {companies.length === 0 && <tr><td className="px-4 py-4 text-slate-500" colSpan={6}>No companies in this period.</td></tr>}
                {companies.map((c) => (
                  <tr key={c.companyId} className="border-b border-slate-100">
                    <td className="px-4 py-3 font-medium">{c.companyName}</td>
                    <td className="px-4 py-3 text-right">{sar(c.revenue)}</td>
                    <td className="px-4 py-3 text-right">{sar(c.costs)}</td>
                    <td className={`px-4 py-3 text-right font-medium ${c.projectResult >= 0 ? "text-teal-700" : "text-red-700"}`}>{c.projectResult >= 0 ? "+" : "−"}{sar(Math.abs(c.projectResult))}</td>
                    <td className="px-4 py-3 text-right">{sar(c.ganda)}</td>
                    <td className={`px-4 py-3 text-right font-bold ${c.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{c.result >= 0 ? "+" : "−"}{sar(Math.abs(c.result))}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-4 py-3">Total</td>
                  <td className="px-4 py-3 text-right">{sar(totals.revenue)}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.costs)}</td>
                  <td className="px-4 py-3 text-right">{totals.projectResult >= 0 ? "+" : "−"}{sar(Math.abs(totals.projectResult))}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.ganda)}</td>
                  <td className="px-4 py-3 text-right">{totals.result >= 0 ? "+" : "−"}{sar(Math.abs(totals.result))}</td>
                </tr>
              </tbody>
            </table>
          </Card>

          {companies.map((c) => (
            <Card key={`detail-${c.companyId}`} className="mb-5 p-4">
              <h2 className="mb-3 text-base font-semibold text-slate-900">{c.companyName} — project breakdown</h2>
              {c.projects.length === 0 ? (
                <p className="text-sm text-slate-500">No project revenue or costs in this period.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-2 py-2">Project</th><th className="px-2 py-2 text-right">Revenue</th><th className="px-2 py-2 text-right">Costs</th><th className="px-2 py-2 text-right">Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.projects.map((p) => (
                      <tr key={`${p.companyId}|${p.projectId ?? ""}`} className="border-b border-slate-100">
                        <td className="px-2 py-2">{p.projectName}</td>
                        <td className="px-2 py-2 text-right">{sar(p.revenue.total)}</td>
                        <td className="px-2 py-2 text-right">{sar(p.costs.total)}</td>
                        <td className={`px-2 py-2 text-right font-medium ${p.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{p.result >= 0 ? "+" : "−"}{sar(Math.abs(p.result))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
          ))}
        </>
      )}
    </div>
  );
}
