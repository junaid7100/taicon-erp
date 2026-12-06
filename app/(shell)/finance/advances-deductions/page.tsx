"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Advance {
  id: string; employee_id: string; employee_code: string | null; employee_name: string | null;
  advance_date: string; amount: number; reason: string | null; reference: string | null;
  recovered_amount: number; status: string; recovered_in_run_id: string | null;
}
interface Deduction {
  id: string; employee_id: string; employee_code: string | null; employee_name: string | null;
  deduction_type_id: string | null; deduction_type_label: string | null; deduction_date: string;
  amount: number; reason: string | null; reference: string | null; applied_in_run_id: string | null;
}
interface Employee { id: string; employee_code: string; full_name: string }
interface DeductionType { id: string; label: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function AdvancesDeductionsPage() {
  const [tab, setTab] = useState<"advance" | "deduction">("advance");
  const [advances, setAdvances] = useState<Advance[]>([]);
  const [deductions, setDeductions] = useState<Deduction[]>([]);
  const [deductionTypes, setDeductionTypes] = useState<DeductionType[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ employeeId: "", date: new Date().toISOString().slice(0, 10), amount: "", reason: "", reference: "", deductionTypeId: "" });

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (employeeId) q.set("employeeId", employeeId);
    fetch(`/api/finance/advances-deductions?${q}`).then((r) => r.json()).then((d) => {
      setAdvances(d.advances || []);
      setDeductions(d.deductions || []);
      setDeductionTypes(d.deductionTypes || []);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [employeeId]);
  useEffect(() => {
    fetch("/api/employees").then((r) => r.json()).then((d) => setEmployees(d.employees || [])).catch(() => {});
  }, []);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.employeeId) { setError("Choose an employee."); return; }
    if (!form.amount || Number(form.amount) <= 0) { setError("Enter an amount more than 0."); return; }
    const res = await fetch("/api/finance/advances-deductions", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: tab, employeeId: form.employeeId, date: form.date, amount: Number(form.amount),
        reason: form.reason, reference: form.reference,
        deductionTypeId: tab === "deduction" ? form.deductionTypeId || undefined : undefined,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(tab === "advance" ? "Advance recorded — it will be recovered from the next payroll run." : "Deduction recorded — it will be applied to the payroll run of its month.");
    setForm({ ...form, amount: "", reason: "", reference: "", deductionTypeId: "" });
    load();
  };

  const openAdvances = advances.filter((a) => a.status !== "RECOVERED");
  const openAdvTotal = openAdvances.reduce((s, a) => s + (a.amount - a.recovered_amount), 0);

  return (
    <div>
      <PageHeader title="Advances & deductions" subtitle="Worker advances and deductions, per employee (spec §7.4). Advances are recovered from payroll; deductions appear on the salary slip.">
        <Link className={btnSecondary} href="/finance/payroll">Payroll</Link>
        <a className={btnSecondary} href="/api/exports/finance?format=csv&kind=advances">Advances CSV</a>
        <a className={btnSecondary} href="/api/exports/finance?format=xlsx&kind=advances">Advances Excel</a>
        <a className={btnSecondary} href="/api/exports/finance?format=csv&kind=deductions">Deductions CSV</a>
        <a className={btnSecondary} href="/api/exports/finance?format=xlsx&kind=deductions">Deductions Excel</a>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 flex gap-2">
        <button className={tab === "advance" ? btnPrimary : btnSecondary} onClick={() => setTab("advance")}>Advances ({advances.length})</button>
        <button className={tab === "deduction" ? btnPrimary : btnSecondary} onClick={() => setTab("deduction")}>Deductions ({deductions.length})</button>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Card className="p-4"><p className="text-xs text-slate-500">Open advances (unrecovered)</p><p className="text-2xl font-bold text-slate-900">{sar(openAdvTotal)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Advances recorded</p><p className="text-2xl font-bold text-slate-900">{advances.length}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Deductions recorded</p><p className="text-2xl font-bold text-slate-900">{deductions.length}</p></Card>
      </div>

      <p className="mb-5 text-xs text-slate-500">Note: the seeded advance ADV-PC-001 (Muhammad Ahmed, SAR 500) is dated 05 Jan 2027 on purpose — a December advance would be recovered by the December payroll run and change the worked example (EMP-0001 net SAR 2,755). January advances are recovered by the January run.</p>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Record a {tab === "advance" ? "worker advance" : "deduction"}</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Employee</label>
            <select className={inputCls} value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
              <option value="">Choose employee…</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Date</label>
            <input type="date" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Amount (SAR)</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          {tab === "deduction" && (
            <div>
              <label className={labelCls}>Type</label>
              <select className={inputCls} value={form.deductionTypeId} onChange={(e) => setForm({ ...form, deductionTypeId: e.target.value })}>
                <option value="">Other (no type)</option>
                {deductionTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className={labelCls}>Reason</label>
            <input className={inputCls} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input className={inputCls} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
          </div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submit}>Record {tab}</button>
      </Card>

      <Card className="mb-5 p-4">
        <label className={labelCls}>Filter by employee</label>
        <select className={inputCls} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">All employees</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}
        </select>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : tab === "advance" ? (
        advances.length === 0 ? (
          <Card className="p-6 text-sm text-slate-500">No advances recorded yet.</Card>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Amount</th>
                  <th className="px-4 py-3">Reason</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {advances.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100">
                    <td className="px-4 py-3"><Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${a.employee_id}`}>{a.employee_name}</Link><p className="text-xs text-slate-500">{a.employee_code}</p></td>
                    <td className="px-4 py-3">{formatDateShort(a.advance_date)}</td>
                    <td className="px-4 py-3 font-medium">{sar(a.amount)}</td>
                    <td className="px-4 py-3">{a.reason || "—"}</td>
                    <td className="px-4 py-3">{a.reference || "—"}</td>
                    <td className="px-4 py-3">{a.status === "RECOVERED" ? "Recovered" : a.status === "PARTIALLY_RECOVERED" ? "Partially recovered" : "Open"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )
      ) : deductions.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No deductions recorded yet.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Amount</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3">Applied</th>
              </tr>
            </thead>
            <tbody>
              {deductions.map((d) => (
                <tr key={d.id} className="border-b border-slate-100">
                  <td className="px-4 py-3"><Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${d.employee_id}`}>{d.employee_name}</Link><p className="text-xs text-slate-500">{d.employee_code}</p></td>
                  <td className="px-4 py-3">{formatDateShort(d.deduction_date)}</td>
                  <td className="px-4 py-3">{d.deduction_type_label || "Other"}</td>
                  <td className="px-4 py-3 font-medium">{sar(d.amount)}</td>
                  <td className="px-4 py-3">{d.reason || "—"}</td>
                  <td className="px-4 py-3">{d.reference || "—"}</td>
                  <td className="px-4 py-3">{d.applied_in_run_id ? "Applied to a run" : "Not yet applied"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
