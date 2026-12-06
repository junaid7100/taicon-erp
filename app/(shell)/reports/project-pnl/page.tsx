"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, HBarChart } from "@/components/charts";

interface PnlRevenueBreakdown { claims: number; externalRentalIncome: number; manualOther: number; total: number }
interface PnlCostBreakdown { payroll: number; externalRental: number; ownedInternalCost: number; pettyCash: number; direct: number; inventory: number; manualOther: number; total: number }
interface ProjectPnlRow {
  projectId: string | null; projectName: string; companyId: string; companyName: string | null;
  revenue: PnlRevenueBreakdown; costs: PnlCostBreakdown; result: number;
}
interface PnlMemos {
  rentAccrued: number; rentPaid: number; rentUnpaid: number; ownedBaseTotal: number;
  ownedIdleCounted: number; deductionsApplied: number; advancesOutstanding: number;
}
interface Option { id: string; name: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ProjectPnlPage() {
  const [from, setFrom] = useState("2026-12-01");
  const [to, setTo] = useState("2026-12-31");
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<ProjectPnlRow[]>([]);
  const [totals, setTotals] = useState({ revenue: 0, costs: 0, result: 0 });
  const [gandaTotal, setGandaTotal] = useState(0);
  const [memos, setMemos] = useState<PnlMemos>({ rentAccrued: 0, rentPaid: 0, rentUnpaid: 0, ownedBaseTotal: 0, ownedIdleCounted: 0, deductionsApplied: 0, advancesOutstanding: 0 });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projectOptions, setProjectOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    fetch(`/api/reports/project-pnl?${q}`).then((r) => r.json()).then((d) => {
      setProjects(d.projects || []);
      setTotals(d.totals || { revenue: 0, costs: 0, result: 0 });
      setGandaTotal(d.gandaTotal || 0);
      setMemos(d.memos || { rentAccrued: 0, rentPaid: 0, rentUnpaid: 0, ownedBaseTotal: 0, ownedIdleCounted: 0, deductionsApplied: 0, advancesOutstanding: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to, companyId, projectId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => setCompanies(d.companies || [])).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjectOptions((d.projects || []).map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })))).catch(() => {});
  }, []);

  const exportHref = (format: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    return `/api/exports/ledger?format=${format}&kind=project-pnl&${q}`;
  };

  return (
    <div>
      <PageHeader title="Project P&L" subtitle="Project Profit/Loss = Project Revenue − Project Costs (spec §14.1). Built from the same ledger view as the money-in/out statement, so P&L and ledger can never disagree. G&A is shown separately and never enters a project row.">
        <Link className={btnSecondary} href="/reports/company-pnl">Company P&L</Link>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Revenue vs costs by project" subtitle="Selected period, SAR" empty={projects.length === 0}>
          <HBarChart money data={projects.map((p) => ({ label: p.projectName, a: p.revenue.total, b: p.costs.total, aLabel: "Revenue", bLabel: "Costs" }))} />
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
        <div className="grid gap-3 md:grid-cols-4">
          <div><label className={labelCls}>From</label><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={labelCls}>To</label><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">All companies</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              {projectOptions.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : projects.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No project revenue or costs in this period. G&A in the period: {sar(gandaTotal)}.</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-slate-500">Project revenue</p><p className="text-2xl font-bold text-teal-700">{sar(totals.revenue)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Project costs</p><p className="text-2xl font-bold text-red-700">{sar(totals.costs)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Project result</p><p className={`text-2xl font-bold ${totals.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{totals.result >= 0 ? "+" : "−"}{sar(Math.abs(totals.result))}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Company G&A (not a project cost)</p><p className="text-2xl font-bold text-slate-900">{sar(gandaTotal)}</p><p className="text-xs text-slate-500">Subtracted at company level only (§14.2)</p></Card>
          </div>
          {projects.map((p) => (
            <Card key={`${p.companyId}|${p.projectId ?? ""}`} className="mb-5 p-4">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-base font-semibold text-slate-900">{p.projectName} <span className="text-sm font-normal text-slate-500">· {p.companyName}</span></h2>
                <p className={`text-lg font-bold ${p.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{p.result >= 0 ? "+" : "−"}{sar(Math.abs(p.result))}</p>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <p className="mb-2 text-sm font-medium text-slate-700">Revenue — {sar(p.revenue.total)}</p>
                  <dl className="text-sm">
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Structure claims</dt><dd>{sar(p.revenue.claims)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>External rental income</dt><dd>{sar(p.revenue.externalRentalIncome)}</dd></div>
                    <div className="flex justify-between py-1"><dt>Other approved income (manual)</dt><dd>{sar(p.revenue.manualOther)}</dd></div>
                  </dl>
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium text-slate-700">Costs — {sar(p.costs.total)}</p>
                  <dl className="text-sm">
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Payroll</dt><dd>{sar(p.costs.payroll)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>External rental (vendor payments)</dt><dd>{sar(p.costs.externalRental)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Company-owned internal cost (idle)</dt><dd>{sar(p.costs.ownedInternalCost)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Petty-cash expenses</dt><dd>{sar(p.costs.pettyCash)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Direct expenses</dt><dd>{sar(p.costs.direct)}</dd></div>
                    <div className="flex justify-between border-b border-slate-100 py-1"><dt>Inventory purchases</dt><dd>{sar(p.costs.inventory)}</dd></div>
                    <div className="flex justify-between py-1"><dt>Other site costs (manual / advances)</dt><dd>{sar(p.costs.manualOther)}</dd></div>
                  </dl>
                </div>
              </div>
            </Card>
          ))}
        </>
      )}

      <Card className="p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Memos — why P&L costs differ from gross rent and full internal cost</h2>
        <p className="mb-3 text-xs text-slate-500">Information only — memos never enter the totals.</p>
        <dl className="grid gap-2 text-sm md:grid-cols-2">
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Rent accrued (timesheets, gross)</dt><dd>{sar(memos.rentAccrued)}</dd></div>
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Rent paid (vendor payments)</dt><dd>{sar(memos.rentPaid)}</dd></div>
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Rent accrued but not yet paid</dt><dd>{sar(memos.rentUnpaid)}</dd></div>
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Owned-equipment internal base (used + idle)</dt><dd>{sar(memos.ownedBaseTotal)}</dd></div>
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Of which idle expense counted in costs</dt><dd>{sar(memos.ownedIdleCounted)}</dd></div>
          <div className="flex justify-between border-b border-slate-100 py-1"><dt>Vendor deductions applied</dt><dd>{sar(memos.deductionsApplied)}</dd></div>
          <div className="flex justify-between py-1"><dt>Vendor advances still outstanding</dt><dd>{sar(memos.advancesOutstanding)}</dd></div>
        </dl>
      </Card>
    </div>
  );
}
