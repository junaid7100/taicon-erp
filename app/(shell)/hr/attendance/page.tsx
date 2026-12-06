"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Employee { id: string; employee_code: string; full_name: string; occupation_label: string | null; project_name: string | null }
interface Attendance {
  id: string; status: string; overtime_hours: number; friday_duty: number; watchman_duty: number;
  watchman_double: number; overtime_amount: number | null; friday_amount: number | null;
  watchman_amount: number | null; comment: string | null;
}
interface Row { employee: Employee; attendance: Attendance | null }
interface Option { id: string; name?: string; company_id?: string }

const EMPTY_ROW = { status: "", overtimeHours: "", fridayDuty: false, watchmanDuty: false, watchmanDouble: false, comment: "" };

export default function AttendancePage() {
  const today = new Date().toISOString().slice(0, 10);
  const [date, setDate] = useState(today);
  const [companyId, setCompanyId] = useState("");
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [projectId, setProjectId] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("");
  const [saving, setSaving] = useState<string>("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ date });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    fetch(`/api/hr/attendance?${q}`).then((r) => r.json()).then((d) => setRows(d.rows || [])).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [date, companyId, projectId]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setCompanyId(d.companies[0].id); }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const canEnter = role === "HR" || role === "CHIEF_ADMIN";
  const canPrice = role === "FINANCE" || role === "CHIEF_ADMIN";
  const companyProjects = projects.filter((p) => !companyId || p.company_id === companyId);

  const saveRow = async (row: Row, form: typeof EMPTY_ROW) => {
    setError(""); setNotice("");
    if (!form.status) { setError(`Choose Present or Absent for ${row.employee.full_name} first.`); return; }
    setSaving(row.employee.id);
    const res = await fetch("/api/hr/attendance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: row.employee.id, date, projectId: projectId || null, status: form.status,
        overtimeHours: Number(form.overtimeHours || 0), fridayDuty: form.fridayDuty,
        watchmanDuty: form.watchmanDuty, watchmanDouble: form.watchmanDouble, comment: form.comment,
      }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving("");
    if (!res.ok) { setError(d.error || "Could not save attendance."); return; }
    setNotice(`Saved attendance for ${row.employee.full_name} — ${formatDateShort(date)}.`);
    load();
  };

  const saveAmounts = async (row: Row, amounts: { overtimeAmount: string; fridayAmount: string; watchmanAmount: string }) => {
    if (!row.attendance) return;
    setError(""); setNotice("");
    setSaving(`${row.employee.id}-amounts`);
    const res = await fetch(`/api/hr/attendance/${row.attendance.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        overtimeAmount: amounts.overtimeAmount === "" ? null : Number(amounts.overtimeAmount),
        fridayAmount: amounts.fridayAmount === "" ? null : Number(amounts.fridayAmount),
        watchmanAmount: amounts.watchmanAmount === "" ? null : Number(amounts.watchmanAmount),
      }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving("");
    if (!res.ok) { setError(d.error || "Could not save duty amounts."); return; }
    setNotice(`Saved duty amounts for ${row.employee.full_name}.`);
    load();
  };

  return (
    <div>
      <PageHeader title="Daily attendance" subtitle="HR enters attendance by project and date, from foreman information (spec §6.1). An employee may be Present and perform one or more additional paid duties the same day.">
        <Link className={btnSecondary} href="/hr/attendance/monthly">Monthly view</Link>
        <a className={btnSecondary} href={`/api/exports/hr?format=csv&kind=attendance&month=${date.slice(0, 7)}`}>CSV</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=xlsx&kind=attendance&month=${date.slice(0, 7)}`}>Excel</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=pdf&kind=attendance&month=${date.slice(0, 7)}`}>PDF</a>
      </PageHeader>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Date</label>
            <input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">Company level (no project)</option>
              {companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
        <p className="mt-3 text-xs text-slate-500">
          Re-entering the same day updates the record — it never creates a duplicate. Duty amounts are priced by Finance (spec §6.2); HR does not need payment terms at attendance time.
        </p>
      </Card>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading attendance…</Card>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No employees in this company yet.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">OT hours</th>
                <th className="px-4 py-3">Friday duty</th>
                <th className="px-4 py-3">Watchman</th>
                <th className="px-4 py-3">Watchman double</th>
                <th className="px-4 py-3">Comment / reason</th>
                <th className="px-4 py-3">Amounts (SAR)</th>
                <th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => <AttendanceRowEditor key={row.employee.id} row={row} date={date} canEnter={canEnter} canPrice={canPrice} saving={saving} onSave={saveRow} onSaveAmounts={saveAmounts} />)}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}

function AttendanceRowEditor({ row, date, canEnter, canPrice, saving, onSave, onSaveAmounts }: {
  row: Row; date: string; canEnter: boolean; canPrice: boolean; saving: string;
  onSave: (row: Row, form: typeof EMPTY_ROW) => void;
  onSaveAmounts: (row: Row, amounts: { overtimeAmount: string; fridayAmount: string; watchmanAmount: string }) => void;
}) {
  const a = row.attendance;
  const [form, setForm] = useState({
    status: a?.status || "",
    overtimeHours: a ? String(a.overtime_hours) : "",
    fridayDuty: !!a?.friday_duty,
    watchmanDuty: !!a?.watchman_duty,
    watchmanDouble: !!a?.watchman_double,
    comment: a?.comment || "",
  });
  const [amounts, setAmounts] = useState({
    overtimeAmount: a?.overtime_amount !== null && a?.overtime_amount !== undefined ? String(a.overtime_amount) : "",
    fridayAmount: a?.friday_amount !== null && a?.friday_amount !== undefined ? String(a.friday_amount) : "",
    watchmanAmount: a?.watchman_amount !== null && a?.watchman_amount !== undefined ? String(a.watchman_amount) : "",
  });
  // Refresh the local form when a new day / project is loaded.
  useEffect(() => {
    setForm({
      status: a?.status || "",
      overtimeHours: a ? String(a.overtime_hours) : "",
      fridayDuty: !!a?.friday_duty,
      watchmanDuty: !!a?.watchman_duty,
      watchmanDouble: !!a?.watchman_double,
      comment: a?.comment || "",
    });
    setAmounts({
      overtimeAmount: a?.overtime_amount !== null && a?.overtime_amount !== undefined ? String(a.overtime_amount) : "",
      fridayAmount: a?.friday_amount !== null && a?.friday_amount !== undefined ? String(a.friday_amount) : "",
      watchmanAmount: a?.watchman_amount !== null && a?.watchman_amount !== undefined ? String(a.watchman_amount) : "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a?.id, date]);

  const amountText = (v: number | null | undefined, label: string) =>
    v === null || v === undefined ? <span className="text-amber-700">{label}: unpriced</span> : <span>{label}: SAR {v}</span>;

  return (
    <tr className="border-b border-slate-100 align-top">
      <td className="px-4 py-3">
        <Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${row.employee.id}`}>{row.employee.full_name}</Link>
        <p className="text-xs text-slate-500">{row.employee.employee_code} · {row.employee.occupation_label || ""}{row.employee.project_name ? ` · ${row.employee.project_name}` : ""}</p>
      </td>
      <td className="px-4 py-3">
        <select className={inputCls} value={form.status} disabled={!canEnter} onChange={(e) => setForm({ ...form, status: e.target.value })}>
          <option value="">—</option>
          <option value="PRESENT">Present</option>
          <option value="ABSENT">Absent</option>
        </select>
      </td>
      <td className="px-4 py-3">
        <input type="number" min="0" step="0.5" className={inputCls} value={form.overtimeHours} disabled={!canEnter} placeholder="0" onChange={(e) => setForm({ ...form, overtimeHours: e.target.value })} />
      </td>
      <td className="px-4 py-3 text-center"><input type="checkbox" checked={form.fridayDuty} disabled={!canEnter} onChange={(e) => setForm({ ...form, fridayDuty: e.target.checked })} /></td>
      <td className="px-4 py-3 text-center"><input type="checkbox" checked={form.watchmanDuty} disabled={!canEnter} onChange={(e) => setForm({ ...form, watchmanDuty: e.target.checked })} /></td>
      <td className="px-4 py-3 text-center"><input type="checkbox" checked={form.watchmanDouble} disabled={!canEnter} onChange={(e) => setForm({ ...form, watchmanDouble: e.target.checked })} /></td>
      <td className="px-4 py-3">
        <input className={inputCls} value={form.comment} disabled={!canEnter} placeholder="Reason / note" onChange={(e) => setForm({ ...form, comment: e.target.value })} />
      </td>
      <td className="px-4 py-3">
        {canPrice && a ? (
          <div className="space-y-1">
            <input type="number" min="0" step="0.01" className={inputCls} placeholder="OT SAR" title="Overtime amount (SAR)" value={amounts.overtimeAmount} onChange={(e) => setAmounts({ ...amounts, overtimeAmount: e.target.value })} />
            <input type="number" min="0" step="0.01" className={inputCls} placeholder="Friday SAR" title="Friday duty amount (SAR) — blank = Base ÷ 30" value={amounts.fridayAmount} onChange={(e) => setAmounts({ ...amounts, fridayAmount: e.target.value })} />
            <input type="number" min="0" step="0.01" className={inputCls} placeholder="Watchman SAR" title="Watchman amount (SAR) — double duty is always SAR 1,200" value={amounts.watchmanAmount} onChange={(e) => setAmounts({ ...amounts, watchmanAmount: e.target.value })} />
            <button className={btnSecondary} disabled={saving === `${row.employee.id}-amounts`} onClick={() => onSaveAmounts(row, amounts)}>
              {saving === `${row.employee.id}-amounts` ? "Saving…" : "Save amounts"}
            </button>
          </div>
        ) : a ? (
          <div className="space-y-0.5 text-xs text-slate-500">
            <p>{amountText(a.overtime_amount, "OT")}</p>
            <p>{amountText(a.friday_amount, "Friday")}</p>
            <p>{amountText(a.watchman_amount, "Watchman")}</p>
            {a.watchman_double === 1 && <p>Double duty: SAR 1,200</p>}
          </div>
        ) : (
          <span className="text-xs text-slate-400">—</span>
        )}
      </td>
      <td className="px-4 py-3">
        {canEnter && (
          <button className={btnPrimary} disabled={saving === row.employee.id} onClick={() => onSave(row, form)}>
            {saving === row.employee.id ? "Saving…" : a ? "Update" : "Save"}
          </button>
        )}
      </td>
    </tr>
  );
}
