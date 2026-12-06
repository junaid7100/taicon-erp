"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, HBarChart } from "@/components/charts";

interface ConsolidatedRow {
  companyId: string | null; companyName: string; hasData: boolean;
  revenue: number; costs: number; ganda: number; result: number;
}

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ConsolidatedPage() {
  const [from, setFrom] = useState("2026-12-01");
  const [to, setTo] = useState("2026-12-31");
  const [companies, setCompanies] = useState<ConsolidatedRow[]>([]);
  const [totals, setTotals] = useState({ revenue: 0, costs: 0, ganda: 0, result: 0 });
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    fetch(`/api/reports/consolidated?${q}`).then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      setTotals(d.totals || { revenue: 0, costs: 0, ganda: 0, result: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to]);

  const exportHref = (format: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    return `/api/exports/ledger?format=${format}&kind=consolidated&${q}`;
  };

  return (
    <div>
      <PageHeader title="Consolidated" subtitle="Management roll-up of TAICON + BTIC + Island (spec §14.3). This never merges the legal entities — each company's result stays its own, and the total is only the sum of the company results.">
        <Link className={btnSecondary} href="/reports/company-pnl">Company P&L</Link>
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
        <div className="grid gap-3 md:grid-cols-2">
          <div><label className={labelCls}>From</label><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={labelCls}>To</label><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-slate-500">Consolidated revenue</p><p className="text-2xl font-bold text-teal-700">{sar(totals.revenue)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Consolidated project costs</p><p className="text-2xl font-bold text-red-700">{sar(totals.costs)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Consolidated G&A</p><p className="text-2xl font-bold text-slate-900">{sar(totals.ganda)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Consolidated result</p><p className={`text-2xl font-bold ${totals.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{totals.result >= 0 ? "+" : "−"}{sar(Math.abs(totals.result))}</p></Card>
          </div>

          <Card className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Company</th><th className="px-4 py-3 text-right">Revenue</th><th className="px-4 py-3 text-right">Project costs</th>
                  <th className="px-4 py-3 text-right">G&A</th><th className="px-4 py-3 text-right">Result</th>
                </tr>
              </thead>
              <tbody>
                {companies.map((c) => (
                  <tr key={c.companyName} className="border-b border-slate-100">
                    <td className="px-4 py-3 font-medium">{c.companyName}{!c.hasData && <p className="text-xs font-normal text-slate-500">No data — not set up yet</p>}</td>
                    <td className="px-4 py-3 text-right">{sar(c.revenue)}</td>
                    <td className="px-4 py-3 text-right">{sar(c.costs)}</td>
                    <td className="px-4 py-3 text-right">{sar(c.ganda)}</td>
                    <td className={`px-4 py-3 text-right font-bold ${c.result >= 0 ? "text-teal-700" : "text-red-700"}`}>{c.result >= 0 ? "+" : "−"}{sar(Math.abs(c.result))}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-4 py-3">Consolidated total</td>
                  <td className="px-4 py-3 text-right">{sar(totals.revenue)}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.costs)}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.ganda)}</td>
                  <td className="px-4 py-3 text-right">{totals.result >= 0 ? "+" : "−"}{sar(Math.abs(totals.result))}</td>
                </tr>
              </tbody>
            </table>
          </Card>
          <p className="mt-4 text-xs text-slate-500">BTIC and Island are named in the spec (§4) but are not set up in the system yet — their rows are zero by design, never invented. The roll-up adds the companies; it never merges their legal identities.</p>
        </>
      )}
    </div>
  );
}
