"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Employee {
  id: string; employee_code: string; full_name: string; arabic_name: string | null;
  occupation_label: string | null; company_name: string | null; project_name: string | null;
  status: string; joining_date: string | null; nationality: string | null; missing: string[];
}
interface Option { id: string; label?: string; name?: string; company_id?: string }

const STATUS_STYLE: Record<string, string> = {
  WORKING: "bg-teal-50 text-teal-700",
  VACATION: "bg-amber-50 text-amber-700",
  REJOINING: "bg-sky-50 text-sky-700",
  EXIT: "bg-slate-100 text-slate-500",
};

const EMPTY_FORM = {
  fullName: "", arabicName: "", fatherName: "", dateOfBirth: "", nationality: "",
  companyId: "", projectId: "", occupationId: "", status: "WORKING", joiningDate: "",
  iqamaNumber: "", passportNumber: "", borderNumber: "", visaNumber: "", insuranceNumber: "",
  bankName: "", accountNumber: "", iban: "", saudiContact: "", homeContact: "", email: "",
};

export default function EmployeesPage() {
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("");
  const [occupations, setOccupations] = useState<Option[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [occupationId, setOccupationId] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [error, setError] = useState("");

  const load = () => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (status) q.set("status", status);
    if (occupationId) q.set("occupationId", occupationId);
    setLoading(true);
    fetch(`/api/employees?${q}`).then((r) => r.json()).then((d) => setEmployees(d.employees || [])).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [search, status, occupationId]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/master-data?type=OCCUPATION").then((r) => r.json()).then((d) => setOccupations(d.values || [])).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: d.companies[0].id })); }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const canWrite = role === "HR" || role === "CHIEF_ADMIN";
  const companyProjects = projects.filter((p) => !form.companyId || p.company_id === form.companyId);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/employees", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not add employee"); return; }
    setShowForm(false);
    setForm({ ...EMPTY_FORM, companyId: form.companyId });
    load();
  }

  return (
    <div>
      <PageHeader title="Employees" subtitle="HR records the profile and placement; base salary is set by Finance.">
        <a className={btnSecondary} href="/api/exports/employees?format=csv">CSV</a>
        <a className={btnSecondary} href="/api/exports/employees?format=xlsx">Excel</a>
        <a className={btnSecondary} href="/api/exports/employees?format=pdf">PDF</a>
        {canWrite && <button className={btnPrimary} onClick={() => setShowForm(!showForm)}>Add employee</button>}
      </PageHeader>

      {showForm && (
        <Card className="mb-5 p-5">
          <form onSubmit={create} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Identity</h2></div>
            <div><label className={labelCls}>Full name *</label><input className={inputCls} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required /></div>
            <div><label className={labelCls}>Arabic name</label><input className={inputCls} dir="rtl" placeholder="العربية" value={form.arabicName} onChange={(e) => setForm({ ...form, arabicName: e.target.value })} /></div>
            <div><label className={labelCls}>Father name</label><input className={inputCls} value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} /></div>
            <div><label className={labelCls}>Nationality</label><input className={inputCls} value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} /></div>
            <div><label className={labelCls}>Date of birth</label><input type="date" className={inputCls} value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></div>
            <div><label className={labelCls}>Email</label><input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>

            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Employment</h2></div>
            <div><label className={labelCls}>Occupation *</label><select className={inputCls} value={form.occupationId} onChange={(e) => setForm({ ...form, occupationId: e.target.value })} required><option value="">Choose…</option>{occupations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
            <div><label className={labelCls}>Status</label><select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{["WORKING", "VACATION", "REJOINING", "EXIT"].map((s) => <option key={s}>{s}</option>)}</select></div>
            <div><label className={labelCls}>Joining date</label><input type="date" className={inputCls} value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} /></div>

            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Placement</h2><p className="text-xs text-slate-500">Transfers later create allocation history — the employee record is never duplicated.</p></div>
            <div><label className={labelCls}>Company *</label><select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, projectId: "" })} required><option value="">Choose…</option>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div><label className={labelCls}>Project</label><select className={inputCls} value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Company level (no project)</option>{companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>

            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Identity documents</h2></div>
            <div><label className={labelCls}>Iqama number</label><input className={inputCls} value={form.iqamaNumber} onChange={(e) => setForm({ ...form, iqamaNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Passport number</label><input className={inputCls} value={form.passportNumber} onChange={(e) => setForm({ ...form, passportNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Border number</label><input className={inputCls} value={form.borderNumber} onChange={(e) => setForm({ ...form, borderNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Visa number</label><input className={inputCls} value={form.visaNumber} onChange={(e) => setForm({ ...form, visaNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Insurance number</label><input className={inputCls} value={form.insuranceNumber} onChange={(e) => setForm({ ...form, insuranceNumber: e.target.value })} /></div>

            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Bank</h2></div>
            <div><label className={labelCls}>Bank</label><input className={inputCls} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></div>
            <div><label className={labelCls}>Account number</label><input className={inputCls} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></div>
            <div><label className={labelCls}>IBAN</label><input className={inputCls} value={form.iban} onChange={(e) => setForm({ ...form, iban: e.target.value })} /></div>

            <div className="md:col-span-3"><h2 className="text-sm font-semibold text-slate-900">Contacts</h2></div>
            <div><label className={labelCls}>Saudi contact</label><input className={inputCls} value={form.saudiContact} onChange={(e) => setForm({ ...form, saudiContact: e.target.value })} /></div>
            <div><label className={labelCls}>Home country contact</label><input className={inputCls} value={form.homeContact} onChange={(e) => setForm({ ...form, homeContact: e.target.value })} /></div>
            {error && <p className="text-sm text-red-700 md:col-span-3">{error}</p>}
            <div className="flex gap-2 md:col-span-3">
              <button type="submit" className={btnPrimary}>Add employee</button>
              <button type="button" className={btnSecondary} onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <input className={inputCls} placeholder="Search name, ID, Iqama or passport" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{["WORKING", "VACATION", "REJOINING", "EXIT"].map((s) => <option key={s}>{s}</option>)}</select>
          <select className={inputCls} value={occupationId} onChange={(e) => setOccupationId(e.target.value)}><option value="">All occupations</option>{occupations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading employees…</Card>
      ) : employees.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No employees yet. Add the first employee to get started.</Card>
      ) : (
        <Card>
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-3">ID</th><th className="px-4 py-3">Name</th><th className="px-4 py-3">Occupation</th>
              <th className="px-4 py-3">Company / Project</th><th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Joined</th><th className="px-4 py-3">Missing documents</th>
            </tr></thead>
            <tbody>
              {employees.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="px-4 py-3 font-medium text-slate-900">{e.employee_code}</td>
                  <td className="px-4 py-3"><Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${e.id}`}>{e.full_name}</Link>{e.arabic_name && <span className="block text-xs text-slate-500" dir="rtl">{e.arabic_name}</span>}</td>
                  <td className="px-4 py-3 text-slate-600">{e.occupation_label || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{e.company_name}{e.project_name ? ` / ${e.project_name}` : ""}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[e.status] || ""}`}>{e.status}</span></td>
                  <td className="px-4 py-3 text-slate-600">{formatDateShort(e.joining_date)}</td>
                  <td className="px-4 py-3 text-slate-600">{e.missing.length > 0 ? <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-700">{e.missing.join(", ")}</span> : <span className="text-xs text-slate-400">None</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-3 text-xs text-slate-500">{employees.length} employee{employees.length === 1 ? "" : "s"}</p>
        </Card>
      )}
    </div>
  );
}
