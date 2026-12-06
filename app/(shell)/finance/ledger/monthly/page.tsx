"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, DailyMoneyChart } from "@/components/charts";
import { formatDateShort } from "@/lib/dates";

interface MoneyEvent {
  id: string; date: string; direction: "IN" | "OUT"; category: string; projectName: string | null;
  party: string | null; equipmentCode: string | null; structureReference: string | null;
  paymentMethodLabel: string | null; reference: string | null; amount: number;
}
interface DayRow { date: string; moneyIn: number; moneyOut: number; net: number; count: number }
interface Option { id: string; name: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyLedgerPage() {
  const [month, setMonth] = useState("2026-12");
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [label, setLabel] = useState("");
  const [summary, setSummary] = useState({ moneyIn: 0, moneyOut: 0, net: 0, count: 0, moneyInCount: 0, moneyOutCount: 0, internalOut: 0, cashOut: 0 });
  const [byDay, setByDay] = useState<DayRow[]>([]);
  const [events, setEvents] = useState<MoneyEvent[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ month });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    fetch(`/api/finance/ledger/monthly?${q}`).then((r) => r.json()).then((d) => {
      setLabel(d.label || month);
      setSummary(d.summary || { moneyIn: 0, moneyOut: 0, net: 0, count: 0, moneyInCount: 0, moneyOutCount: 0, internalOut: 0, cashOut: 0 });
      setByDay(d.byDay || []);
      setEvents(d.events || []);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month, companyId, projectId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => setCompanies(d.companies || [])).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects((d.projects || []).map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })))).catch(() => {});
  }, []);

  const daysInMonth = Number(month.slice(5, 7)) ? new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate() : 30;
  const dailyAvgIn = summary.moneyIn / daysInMonth;
  const dailyAvgOut = summary.moneyOut / daysInMonth;
  const exportHref = (format: string) => `/api/exports/ledger?format=${format}&kind=ledger&from=${month}-01&to=${month}-${daysInMonth}${companyId ? `&companyId=${companyId}` : ""}${projectId ? `&projectId=${projectId}` : ""}`;

  return (
    <div>
      <PageHeader title="Monthly money in / out" subtitle="Movements, money in, money out, net and daily average for one month (spec §8).">
        <Link className={btnSecondary} href="/finance/ledger">Full ledger</Link>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Money in vs out by day" subtitle="Selected month" empty={byDay.length === 0}>
          <DailyMoneyChart data={byDay} />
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
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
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
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><p className="text-xs text-slate-500">Money in — {label}</p><p className="text-2xl font-bold text-teal-700">{sar(summary.moneyIn)}</p><p className="text-xs text-slate-500">{summary.moneyInCount} events · daily average {sar(dailyAvgIn)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Money out — {label}</p><p className="text-2xl font-bold text-red-700">{sar(summary.moneyOut)}</p><p className="text-xs text-slate-500">{summary.moneyOutCount} events · daily average {sar(dailyAvgOut)} · cash {sar(summary.cashOut)} · internal {sar(summary.internalOut)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Net — {label}</p><p className={`text-2xl font-bold ${summary.net >= 0 ? "text-teal-700" : "text-red-700"}`}>{summary.net >= 0 ? "+" : "−"}{sar(Math.abs(summary.net))}</p><p className="text-xs text-slate-500">{summary.count} movements</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Days with movement</p><p className="text-2xl font-bold text-slate-900">{byDay.length} of {daysInMonth}</p><p className="text-xs text-slate-500">Days with no movement are omitted</p></Card>
          </div>

          <Card className="mb-5 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Day</th><th className="px-4 py-3 text-right">Money in</th><th className="px-4 py-3 text-right">Money out</th><th className="px-4 py-3 text-right">Net</th><th className="px-4 py-3 text-right">Events</th>
                </tr>
              </thead>
              <tbody>
                {byDay.length === 0 && <tr><td className="px-4 py-4 text-slate-500" colSpan={5}>No movements in {label}.</td></tr>}
                {byDay.map((d) => (
                  <tr key={d.date} className="border-b border-slate-100">
                    <td className="px-4 py-3">{formatDateShort(d.date)}</td>
                    <td className="px-4 py-3 text-right text-teal-700">{sar(d.moneyIn)}</td>
                    <td className="px-4 py-3 text-right text-red-700">{sar(d.moneyOut)}</td>
                    <td className={`px-4 py-3 text-right font-medium ${d.net >= 0 ? "text-teal-700" : "text-red-700"}`}>{d.net >= 0 ? "+" : "−"}{sar(Math.abs(d.net))}</td>
                    <td className="px-4 py-3 text-right">{d.count}</td>
                  </tr>
                ))}
                {byDay.length > 0 && (
                  <tr className="bg-slate-50 font-semibold">
                    <td className="px-4 py-3">Total — {label}</td>
                    <td className="px-4 py-3 text-right text-teal-700">{sar(summary.moneyIn)}</td>
                    <td className="px-4 py-3 text-right text-red-700">{sar(summary.moneyOut)}</td>
                    <td className={`px-4 py-3 text-right ${summary.net >= 0 ? "text-teal-700" : "text-red-700"}`}>{summary.net >= 0 ? "+" : "−"}{sar(Math.abs(summary.net))}</td>
                    <td className="px-4 py-3 text-right">{summary.count}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full min-w-[700px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Date</th><th className="px-4 py-3">Direction</th><th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Project</th><th className="px-4 py-3">Party</th><th className="px-4 py-3">Equipment / Structure</th>
                  <th className="px-4 py-3 text-right">Money in</th><th className="px-4 py-3 text-right">Money out</th>
                </tr>
              </thead>
              <tbody>
                {events.length === 0 && <tr><td className="px-4 py-4 text-slate-500" colSpan={8}>No money events in {label}.</td></tr>}
                {events.map((e) => (
                  <tr key={e.id} className="border-b border-slate-100">
                    <td className="px-4 py-3">{formatDateShort(e.date)}</td>
                    <td className="px-4 py-3"><span className={e.direction === "IN" ? "font-medium text-teal-700" : "font-medium text-red-700"}>{e.direction === "IN" ? "Money In" : "Money Out"}</span></td>
                    <td className="px-4 py-3">{e.category}</td>
                    <td className="px-4 py-3">{e.projectName ?? "Company level"}</td>
                    <td className="px-4 py-3">{e.party || "—"}</td>
                    <td className="px-4 py-3">{e.equipmentCode || e.structureReference || "—"}</td>
                    <td className="px-4 py-3 text-right font-medium text-teal-700">{e.direction === "IN" ? sar(e.amount) : "—"}</td>
                    <td className="px-4 py-3 text-right font-medium text-red-700">{e.direction === "OUT" ? sar(e.amount) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
