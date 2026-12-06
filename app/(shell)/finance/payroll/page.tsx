"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, PayrollTrendChart } from "@/components/charts";

interface Run { id: string; company_id: string; company_name: string | null; month: number; year: number; monthLabel: string; status: string; line_count: number; total_base: number; total_net: number }
interface Line {
  id: string; employee_id: string; employee_code: string | null; employee_name: string | null;
  base_salary: number; present_days: number; absent_days: number; overtime_hours: number;
  overtime_amount: number; friday_duties: number; friday_amount: number; watchman_duties: number;
  watchman_double_days: number; watchman_amount: number; absence_deduction: number;
  advance_recovery: number; other_deductions: number; net_salary: number;
}
interface Slip {
  run: { monthLabel: string; company_name: string | null };
  employee: { id: string; employee_code: string; full_name: string; occupation_label: string | null; company_name: string | null; project_name: string | null };
  line: Line;
  attendance: { presentDays: number; absentDays: number; attendanceRate: number | null; overtimeHours: number; fridayDuties: number; watchmanDuties: number; watchmanDoubleDays: number; unpricedOvertimeHours: number; unpricedWatchmanDays: number };
  advances: { id: string; advance_date: string; amount: number; reason: string | null; reference: string | null }[];
  deductions: { id: string; deduction_date: string; amount: number; reason: string | null; reference: string | null; deduction_type_label: string | null }[];
}
interface Company { id: string; name: string }
interface SalaryRow { id: string; employee_code: string; full_name: string; base_salary: number | null }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PayrollPage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedRunId, setSelectedRunId] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [runTotals, setRunTotals] = useState({ employees: 0, totalBase: 0, totalNet: 0 });
  const [runLoading, setRunLoading] = useState(false);
  const [slip, setSlip] = useState<Slip | null>(null);
  const [slipLoading, setSlipLoading] = useState(false);
  const [salaries, setSalaries] = useState<SalaryRow[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const loadRuns = () => {
    setLoading(true);
    fetch("/api/finance/payroll/runs").then((r) => r.json()).then((d) => setRuns(d.runs || [])).catch(() => {}).finally(() => setLoading(false));
  };
  const loadSalaries = () => {
    fetch("/api/employees").then((r) => r.json()).then(async (d) => {
      const emps = d.employees || [];
      const rows: SalaryRow[] = [];
      for (const e of emps) {
        const s = await fetch(`/api/finance/salary/${e.id}`).then((r) => r.json()).catch(() => ({}));
        rows.push({ id: e.id, employee_code: e.employee_code, full_name: e.full_name, base_salary: s.profile?.base_salary ?? null });
      }
      setSalaries(rows);
    }).catch(() => {});
  };
  useEffect(() => { loadRuns(); loadSalaries(); }, []);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setCompanyId(d.companies[0].id); }).catch(() => {});
  }, []);

  const loadRun = (runId: string) => {
    setSelectedRunId(runId);
    setSlip(null);
    setRunLoading(true);
    fetch(`/api/finance/payroll/runs/${runId}`).then((r) => r.json()).then((d) => {
      setLines(d.lines || []);
      setRunTotals(d.totals || { employees: 0, totalBase: 0, totalNet: 0 });
    }).catch(() => {}).finally(() => setRunLoading(false));
  };

  const startRun = async () => {
    setError(""); setNotice("");
    const [year, m] = month.split("-").map(Number);
    setBusy(true);
    const res = await fetch("/api/finance/payroll/runs", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId, month: m, year }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(d.error || "Could not start the run."); return; }
    setNotice(d.reopened ? `Reopened the existing run for ${d.run.monthLabel} — recomputed from current attendance and salaries.` : `Started payroll run for ${d.run.monthLabel} (${d.lines.length} employees).`);
    loadRuns();
    loadRun(d.run.id);
  };

  const recompute = async () => {
    if (!selectedRunId) return;
    setBusy(true);
    const res = await fetch(`/api/finance/payroll/runs/${selectedRunId}/recompute`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setError(d.error || "Could not recompute the run."); return; }
    setNotice("Run recomputed from current attendance, salaries, advances and deductions.");
    loadRuns();
    loadRun(selectedRunId);
  };

  const openSlip = (line: Line) => {
    setSlipLoading(true);
    fetch(`/api/finance/payroll/runs/${selectedRunId}/slip?employeeId=${line.employee_id}`)
      .then((r) => r.json()).then((d) => setSlip(d)).catch(() => {}).finally(() => setSlipLoading(false));
  };

  const selectedRun = runs.find((r) => r.id === selectedRunId);

  return (
    <div>
      <PageHeader title="Payroll" subtitle="Payroll runs by company and month (spec §6.2–§6.3). Existing runs for the same period are reopened, not duplicated.">
        <Link className={btnSecondary} href="/finance/payroll/monthly">Monthly view</Link>
        <Link className={btnSecondary} href="/finance/advances-deductions">Advances &amp; deductions</Link>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Payroll totals over time" subtitle="Net payroll per run month" empty={runs.length === 0}>
          <PayrollTrendChart
            data={[...runs]
              .sort((a, b) => a.year - b.year || a.month - b.month)
              .map((r) => {
                const [monthName, year] = r.monthLabel.split(" ");
                return { label: `${(monthName || "").slice(0, 3)} ${(year || "").slice(2)}`, totalNet: r.total_net };
              })}
          />
        </ChartCard>
      </div>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Start a run</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div className="flex items-end">
            <button className={btnPrimary} disabled={busy || !companyId} onClick={startRun}>{busy ? "Working…" : "Start run"}</button>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Net = Base − Absence (Base ÷ 30 per absent day) + Overtime + Friday Duty + Watchman Duty − Advance Recovery − Other Deductions. Watchman double duty is SAR 1,200 fixed.
        </p>
      </Card>

      {loading ? (
        <Card className="mb-5 p-6 text-sm text-slate-500">Loading payroll runs…</Card>
      ) : runs.length === 0 ? (
        <Card className="mb-5 p-6 text-sm text-slate-500">No payroll runs yet. Start one above.</Card>
      ) : (
        <Card className="mb-5 overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Month</th><th className="px-4 py-3">Company</th><th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Employees</th><th className="px-4 py-3">Total base</th><th className="px-4 py-3">Total net</th><th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className={`border-b border-slate-100 ${selectedRunId === r.id ? "bg-teal-50" : ""}`}>
                  <td className="px-4 py-3 font-medium">{r.monthLabel}</td>
                  <td className="px-4 py-3">{r.company_name}</td>
                  <td className="px-4 py-3">{r.status}</td>
                  <td className="px-4 py-3">{r.line_count}</td>
                  <td className="px-4 py-3">{sar(r.total_base)}</td>
                  <td className="px-4 py-3 font-medium">{sar(r.total_net)}</td>
                  <td className="px-4 py-3"><button className={btnSecondary} onClick={() => loadRun(r.id)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {selectedRun && (
        <div className="mb-5">
          <Card className="mb-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Run — {selectedRun.company_name}, {selectedRun.monthLabel}</h2>
                <p className="text-xs text-slate-500">{runTotals.employees} employees · total base {sar(runTotals.totalBase)} · total net {sar(runTotals.totalNet)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button className={btnSecondary} disabled={busy} onClick={recompute}>{busy ? "Working…" : "Recompute"}</button>
                <a className={btnSecondary} href={`/api/exports/payroll?runId=${selectedRun.id}&format=csv`}>Salary CSV</a>
                <a className={btnSecondary} href={`/api/exports/payroll?runId=${selectedRun.id}&format=xlsx`}>Excel</a>
                <a className={btnSecondary} href={`/api/exports/payroll?runId=${selectedRun.id}&format=pdf`}>PDF</a>
              </div>
            </div>
          </Card>
          {runLoading ? (
            <Card className="p-6 text-sm text-slate-500">Loading run…</Card>
          ) : (
            <Card className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Base</th><th className="px-4 py-3">Present / Absent</th>
                    <th className="px-4 py-3">OT</th><th className="px-4 py-3">Friday</th><th className="px-4 py-3">Watchman</th>
                    <th className="px-4 py-3">Absence</th><th className="px-4 py-3">Advance</th><th className="px-4 py-3">Deductions</th>
                    <th className="px-4 py-3">Net</th><th className="px-4 py-3"></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr key={l.id} className="border-b border-slate-100">
                      <td className="px-4 py-3">
                        <span className="font-medium">{l.employee_name}</span>
                        <p className="text-xs text-slate-500">{l.employee_code}</p>
                      </td>
                      <td className="px-4 py-3">{sar(l.base_salary)}</td>
                      <td className="px-4 py-3">{l.present_days} / {l.absent_days}</td>
                      <td className="px-4 py-3">{l.overtime_hours}h · {sar(l.overtime_amount)}</td>
                      <td className="px-4 py-3">{l.friday_duties} · {sar(l.friday_amount)}</td>
                      <td className="px-4 py-3">{l.watchman_duties}{l.watchman_double_days > 0 ? ` (${l.watchman_double_days} double)` : ""} · {sar(l.watchman_amount)}</td>
                      <td className="px-4 py-3 text-red-700">−{sar(l.absence_deduction)}</td>
                      <td className="px-4 py-3 text-red-700">−{sar(l.advance_recovery)}</td>
                      <td className="px-4 py-3 text-red-700">−{sar(l.other_deductions)}</td>
                      <td className="px-4 py-3 font-medium">{sar(l.net_salary)}</td>
                      <td className="px-4 py-3"><button className={btnSecondary} onClick={() => openSlip(l)}>Slip</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
          {slipLoading && <Card className="mt-3 p-4 text-sm text-slate-500">Loading salary slip…</Card>}
          {slip && !slipLoading && <SalarySlipCard slip={slip} runId={selectedRunId} onClose={() => setSlip(null)} />}
        </div>
      )}

      <Card className="p-5">
        <h2 className="mb-1 text-sm font-semibold text-slate-900">Base salaries</h2>
        <p className="mb-3 text-xs text-slate-500">Finance-controlled only — HR cannot set or change a base salary (spec §3). Every change is written to the employee&apos;s history as SALARY_CHANGE.</p>
        {salaries.length === 0 ? (
          <p className="text-sm text-slate-500">Loading base salaries…</p>
        ) : (
          <div className="space-y-2">
            {salaries.map((s) => <SalaryRowEditor key={s.id} row={s} onSaved={loadSalaries} />)}
          </div>
        )}
      </Card>
    </div>
  );
}

function SalaryRowEditor({ row, onSaved }: { row: SalaryRow; onSaved: () => void }) {
  const [value, setValue] = useState(row.base_salary === null ? "" : String(row.base_salary));
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState("");
  const save = async () => {
    setSaving(true); setMsg("");
    const res = await fetch(`/api/finance/salary/${row.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseSalary: Number(value) }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setMsg(d.error || "Could not save."); return; }
    setMsg(`Saved — base salary SAR ${d.profile.base_salary}.`);
    onSaved();
  };
  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-2 last:border-0">
      <Link className="w-64 font-medium text-teal-700 hover:underline" href={`/hr/employees/${row.id}`}>{row.full_name} <span className="text-xs text-slate-500">({row.employee_code})</span></Link>
      <input type="number" min="0" step="0.01" className={`${inputCls} w-40`} placeholder="Base salary (SAR)" value={value} onChange={(e) => setValue(e.target.value)} />
      <button className={btnSecondary} disabled={saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
      {msg && <span className="text-xs text-slate-500">{msg}</span>}
    </div>
  );
}

function SalarySlipCard({ slip, runId, onClose }: { slip: Slip; runId: string; onClose: () => void }) {
  const l = slip.line;
  const a = slip.attendance;
  const rows: [string, string][] = [
    ["Base salary", sar(l.base_salary)],
    ["Absence deduction", `−${sar(l.absence_deduction)} (${l.absent_days} days × Base ÷ 30)`],
    ["Overtime", `+${sar(l.overtime_amount)} (${l.overtime_hours} hours)`],
    ["Friday duty", `+${sar(l.friday_amount)} (${l.friday_duties} duties)`],
    ["Watchman duty", `+${sar(l.watchman_amount)} (${l.watchman_duties} duties${l.watchman_double_days > 0 ? `, ${l.watchman_double_days} double × SAR 1,200` : ""})`],
    ["Advance recovery", `−${sar(l.advance_recovery)}`],
    ["Other deductions", `−${sar(l.other_deductions)}`],
    ["Net salary", sar(l.net_salary)],
  ];
  return (
    <Card className="mt-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-slate-900">Salary slip — {slip.employee.full_name} ({slip.employee.employee_code})</h3>
          <p className="text-sm text-slate-500">{slip.run.company_name} · {slip.run.monthLabel} · {slip.employee.occupation_label || ""}{slip.employee.project_name ? ` · ${slip.employee.project_name}` : ""}</p>
        </div>
        <div className="flex gap-2">
          <a className={btnSecondary} href={`/api/exports/payroll?runId=${runId}&employeeId=${slip.employee.id}&format=csv`}>Slip CSV</a>
          <a className={btnSecondary} href={`/api/exports/payroll?runId=${runId}&employeeId=${slip.employee.id}&format=xlsx`}>Slip Excel</a>
          <a className={btnSecondary} href={`/api/exports/payroll?runId=${runId}&employeeId=${slip.employee.id}&format=pdf`}>Slip PDF</a>
          <button className={btnSecondary} onClick={onClose}>Close</button>
        </div>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Money components</h4>
          <dl className="space-y-1 text-sm">
            {rows.map(([k, v]) => (
              <div key={k} className={`flex justify-between gap-4 border-b border-slate-100 pb-1 ${k === "Net salary" ? "font-bold text-slate-900" : "text-slate-700"}`}>
                <dt>{k}</dt><dd>{v}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Monthly attendance totals</h4>
          <dl className="space-y-1 text-sm text-slate-700">
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Present days</dt><dd>{a.presentDays}</dd></div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Absent days</dt><dd>{a.absentDays}</dd></div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Attendance rate</dt><dd>{a.attendanceRate === null ? "—" : `${a.attendanceRate}%`}</dd></div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Overtime</dt><dd>{a.overtimeHours} hours{a.unpricedOvertimeHours > 0 ? ` (${a.unpricedOvertimeHours}h unpriced)` : ""}</dd></div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Friday duties</dt><dd>{a.fridayDuties}</dd></div>
            <div className="flex justify-between gap-4 border-b border-slate-100 pb-1"><dt>Watchman duties</dt><dd>{a.watchmanDuties}{a.watchmanDoubleDays > 0 ? ` (${a.watchmanDoubleDays} double)` : ""}{a.unpricedWatchmanDays > 0 ? ` (${a.unpricedWatchmanDays} unpriced)` : ""}</dd></div>
          </dl>
          {slip.advances.length > 0 && (
            <div className="mt-3">
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Advances recovered in this run</h4>
              <ul className="space-y-1 text-sm text-slate-700">
                {slip.advances.map((x) => <li key={x.id}>SAR {x.amount} — {x.advance_date}{x.reason ? ` · ${x.reason}` : ""}{x.reference ? ` · ${x.reference}` : ""}</li>)}
              </ul>
            </div>
          )}
          {slip.deductions.length > 0 && (
            <div className="mt-3">
              <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Deductions applied in this run</h4>
              <ul className="space-y-1 text-sm text-slate-700">
                {slip.deductions.map((x) => <li key={x.id}>SAR {x.amount} — {x.deduction_type_label || "Deduction"} · {x.deduction_date}{x.reason ? ` · ${x.reason}` : ""}{x.reference ? ` · ${x.reference}` : ""}</li>)}
              </ul>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">
            Unpriced duties count as SAR 0 until Finance enters an amount on the <Link className="text-teal-700 hover:underline" href="/hr/attendance">daily attendance</Link> page — then recompute this run.
          </p>
        </div>
      </div>
    </Card>
  );
}
