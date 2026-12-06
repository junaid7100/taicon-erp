"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { CHART, ChartCard, DonutChart } from "@/components/charts";

interface Timesheet {
  equipmentId: string; equipmentCode: string | null; registrationNo: string | null;
  ownership: string; rateBasis: string; month: string;
  usedDays: number; idleDays: number; downDays: number; offHireDays: number; billableDays: number;
  utilisation: number | null; baseAmount: number; vatRate: number | null; vatAmount: number;
  totalAmount: number; effectiveCostPerUsedDay: number | null; dailyInternalCost: number | null;
  idleExpense: number; externalRental: boolean; generatedAt: string | null;
}

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function TimesheetsPage() {
  const [rows, setRows] = useState<Timesheet[]>([]);
  const [totals, setTotals] = useState({ equipment: 0, usedDays: 0, idleDays: 0, baseTotal: 0, vatTotal: 0, total: 0, idleExpenseTotal: 0 });
  const [monthLabel, setMonthLabel] = useState("");
  const [month, setMonth] = useState("2026-12");
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const canFinance = role === "FINANCE" || role === "CHIEF_ADMIN";

  // Fleet-days donut (Chunk 14 fix — the monthly view had it, this list
  // page had no chart at all). Same figures as the table below, summed
  // over the equipment in this month; no new fetch.
  const fleetUsed = rows.reduce((s, t) => s + t.usedDays, 0);
  const fleetIdle = rows.reduce((s, t) => s + t.idleDays, 0);
  const fleetDown = rows.reduce((s, t) => s + t.downDays, 0);

  const load = () => {
    setLoading(true);
    fetch(`/api/equipment/timesheets?month=${month}`).then((r) => r.json()).then((d) => {
      setRows(d.timesheets || []);
      setTotals(d.totals || { equipment: 0, usedDays: 0, idleDays: 0, baseTotal: 0, vatTotal: 0, total: 0, idleExpenseTotal: 0 });
      setMonthLabel(d.monthLabel || month);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
  }, []);

  const generate = async (equipmentId: string, code: string | null) => {
    setError(""); setNotice("");
    const res = await fetch("/api/equipment/timesheets", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId, month }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not generate the timesheet."); return; }
    setNotice(`Timesheet generated for ${code || equipmentId} — ${monthLabel}.`);
    load();
  };

  return (
    <div>
      <PageHeader title="Timesheets" subtitle={`Per-equipment monthly timesheet for ${monthLabel || month} (spec §10–§11). Non-VAT amount first, then VAT details. Rented monthly: effective cost per used day = Monthly Rent ÷ used days. Company-owned: idle expense = daily internal cost × idle days.`}>
        <Link className={btnSecondary} href="/equipment/timesheets/monthly">Monthly view</Link>
        <Link className={btnSecondary} href="/equipment/vendors">Vendors</Link>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Month</label><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        </div>
        <div className="mt-3 flex gap-2">
          <a className={btnSecondary} href={`/api/exports/equipment?format=csv&kind=timesheet&month=${month}`}>Timesheet CSV</a>
          <a className={btnSecondary} href={`/api/exports/equipment?format=xlsx&kind=timesheet&month=${month}`}>Timesheet Excel</a>
          <a className={btnSecondary} href={`/api/exports/equipment?format=pdf&kind=timesheet&month=${month}`}>Timesheet PDF</a>
        </div>
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Equipment</p><p className="text-2xl font-bold text-slate-900">{totals.equipment}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Base (non-VAT)</p><p className="text-2xl font-bold text-slate-900">{sar(totals.baseTotal)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">VAT</p><p className="text-2xl font-bold text-slate-900">{sar(totals.vatTotal)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Idle expense (owned)</p><p className="text-2xl font-bold text-slate-900">{sar(totals.idleExpenseTotal)}</p></Card>
      </div>

      {!loading && rows.length > 0 && (
        <ChartCard title="Fleet days in month" subtitle={monthLabel || month} empty={fleetUsed + fleetIdle + fleetDown === 0}>
          <DonutChart
            centerLabel="days"
            data={[
              { name: "Used", value: fleetUsed, color: CHART.teal },
              { name: "Idle", value: fleetIdle, color: CHART.amber },
              { name: "Down", value: fleetDown, color: CHART.redLight },
            ]}
          />
        </ChartCard>
      )}

      <Card className="mb-5 p-4">
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-slate-500">No equipment registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Equipment</th><th className="py-2 pr-3">Used / Idle / Down</th>
                <th className="py-2 pr-3">Utilisation</th><th className="py-2 pr-3">Effective / used day</th>
                <th className="py-2 pr-3">Base (non-VAT)</th><th className="py-2 pr-3">VAT</th><th className="py-2 pr-3">Total</th>
                <th className="py-2 pr-3">Idle expense</th><th className="py-2"></th>
              </tr></thead>
              <tbody>
                {rows.map((t) => (
                  <tr key={t.equipmentId} className="border-t border-slate-100">
                    <td className="py-2 pr-3 font-medium">{t.equipmentCode}<br /><span className="text-xs font-normal text-slate-500">{t.registrationNo || "—"} · {t.ownership === "RENTAL" ? `Rental (${t.rateBasis === "MONTHLY" ? "monthly" : "daily"})` : "Company-owned"}{t.externalRental ? " · rented out" : ""}</span></td>
                    <td className="py-2 pr-3">{t.usedDays} / {t.idleDays} / {t.downDays}</td>
                    <td className="py-2 pr-3">{t.utilisation === null ? "—" : `${t.utilisation.toFixed(2)}%`}</td>
                    <td className="py-2 pr-3">{t.ownership === "RENTAL" ? sar(t.effectiveCostPerUsedDay) : t.dailyInternalCost !== null ? `${sar(t.dailyInternalCost)} / day (internal)` : "—"}</td>
                    <td className="py-2 pr-3">{sar(t.baseAmount)}</td>
                    <td className="py-2 pr-3">{t.vatRate === null ? "—" : `${t.vatRate}% · ${sar(t.vatAmount)}`}</td>
                    <td className="py-2 pr-3 font-medium">{sar(t.totalAmount)}</td>
                    <td className="py-2 pr-3">{t.idleExpense > 0 ? sar(t.idleExpense) : "—"}</td>
                    <td className="py-2 text-right">
                      {canFinance && <button className={btnSecondary} onClick={async () => await generate(t.equipmentId, t.equipmentCode)}>{t.generatedAt ? "Regenerate" : "Generate"}</button>}
                      {t.generatedAt && <span className="ml-2 text-xs text-slate-500">Generated</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">
          Timesheets are computed live from attendance + rates, so they always reflect current attendance. “Generate” (Finance) writes the month-end snapshot — the auditable record for the month; re-generating picks up corrected attendance. Idle expense is an internal expense, not a loss, and is excluded from the Expense report. If an asset is rented out externally it counts as utilised, not idle; the rental income is entered by Finance as a money-in entry (Chunk 7 ledger).
        </p>
      </Card>
    </div>
  );
}
