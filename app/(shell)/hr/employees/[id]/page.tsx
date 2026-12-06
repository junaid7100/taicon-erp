"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort, formatRiyadh } from "@/lib/dates";

interface Employee {
  id: string; employee_code: string; full_name: string; arabic_name: string | null;
  father_name: string | null; date_of_birth: string | null; nationality: string | null;
  company_id: string; company_name: string | null; project_id: string | null; project_name: string | null;
  occupation_id: string; occupation_label: string | null; status: string; joining_date: string | null;
  iqama_number: string | null; passport_number: string | null; border_number: string | null;
  visa_number: string | null; insurance_number: string | null; bank_name: string | null;
  account_number: string | null; iban: string | null; saudi_contact: string | null;
  home_contact: string | null; email: string | null; missing: string[];
}
interface Doc {
  id: string; document_type_label: string | null; document_number: string | null;
  issue_date: string | null; expiry_date: string | null; state: string; days_to_expiry: number | null; is_active: number;
}
interface HistoryRow { id: string; event_type: string; summary: string; created_at: string }
interface Option { id: string; label?: string; name?: string; company_id?: string }

const STATE_STYLE: Record<string, string> = {
  Normal: "bg-teal-50 text-teal-700",
  "Expiring Soon": "bg-amber-50 text-amber-700",
  Urgent: "bg-orange-50 text-orange-700",
  "Expires Today": "bg-red-50 text-red-700",
  Expired: "bg-red-100 text-red-800",
};

export default function EmployeeDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [role, setRole] = useState("");
  const [occupations, setOccupations] = useState<Option[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [docTypes, setDocTypes] = useState<Option[]>([]);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [docForm, setDocForm] = useState({ documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
  const [error, setError] = useState("");
  const [docError, setDocError] = useState("");

  const load = () => fetch(`/api/employees/${id}`).then((r) => r.json()).then((d) => {
    if (d.employee) {
      setEmployee(d.employee);
      setForm({
        fullName: d.employee.full_name || "", arabicName: d.employee.arabic_name || "",
        fatherName: d.employee.father_name || "", dateOfBirth: (d.employee.date_of_birth || "").slice(0, 10),
        nationality: d.employee.nationality || "", companyId: d.employee.company_id || "",
        projectId: d.employee.project_id || "", occupationId: d.employee.occupation_id || "",
        status: d.employee.status, joiningDate: (d.employee.joining_date || "").slice(0, 10),
        iqamaNumber: d.employee.iqama_number || "", passportNumber: d.employee.passport_number || "",
        borderNumber: d.employee.border_number || "", visaNumber: d.employee.visa_number || "",
        insuranceNumber: d.employee.insurance_number || "", bankName: d.employee.bank_name || "",
        accountNumber: d.employee.account_number || "", iban: d.employee.iban || "",
        saudiContact: d.employee.saudi_contact || "", homeContact: d.employee.home_contact || "",
        email: d.employee.email || "",
      });
    }
    setDocuments(d.documents || []);
    setHistory(d.history || []);
  }).catch(() => {});

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/master-data?type=OCCUPATION").then((r) => r.json()).then((d) => setOccupations(d.values || [])).catch(() => {});
    fetch("/api/master-data?type=DOCUMENT_TYPE").then((r) => r.json()).then((d) => setDocTypes(d.values || [])).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => setCompanies(d.companies || [])).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const canWrite = role === "HR" || role === "CHIEF_ADMIN";
  const companyProjects = projects.filter((p) => !form.companyId || p.company_id === form.companyId);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch(`/api/employees/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not save"); return; }
    setEditing(false);
    load();
  }

  async function addDoc(e: React.FormEvent) {
    e.preventDefault();
    setDocError("");
    const res = await fetch(`/api/employees/${id}/documents`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(docForm) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setDocError(data.error || "Could not add document"); return; }
    setDocForm({ documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
    load();
  }

  async function deactivateDoc(docId: string) {
    await fetch(`/api/employees/${id}/documents/${docId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isActive: false }) });
    load();
  }

  if (!employee) return <Card className="p-6 text-sm text-slate-500">Loading employee…</Card>;

  return (
    <div>
      <PageHeader title={`${employee.full_name} · ${employee.employee_code}`} subtitle={`${employee.occupation_label || ""} · ${employee.company_name || ""}${employee.project_name ? ` / ${employee.project_name}` : ""}`}>
        <Link className={btnSecondary} href="/hr/employees">Back to employees</Link>
        {canWrite && <button className={btnPrimary} onClick={() => setEditing(!editing)}>{editing ? "Cancel editing" : "Edit"}</button>}
      </PageHeader>

      {employee.missing.length > 0 && (
        <Card className="mb-5 border-red-200 bg-red-50 p-4">
          <p className="text-sm font-medium text-red-800">Missing required documents: {employee.missing.join(", ")}</p>
          <p className="mt-1 text-xs text-red-600">Spec §5.2 — this occupation requires these documents. Add them below.</p>
        </Card>
      )}

      <Card className="mb-5 p-5">
        {!editing ? (
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm md:grid-cols-3">
            {([
              ["Full name", employee.full_name], ["Arabic name", employee.arabic_name],
              ["Father name", employee.father_name], ["Date of birth", formatDateShort(employee.date_of_birth)],
              ["Nationality", employee.nationality], ["Status", employee.status],
              ["Joining date", formatDateShort(employee.joining_date)],
              ["Iqama", employee.iqama_number], ["Passport", employee.passport_number],
              ["Border number", employee.border_number], ["Visa", employee.visa_number],
              ["Insurance", employee.insurance_number], ["Bank", employee.bank_name],
              ["Account number", employee.account_number], ["IBAN", employee.iban],
              ["Saudi contact", employee.saudi_contact], ["Home contact", employee.home_contact],
              ["Email", employee.email],
            ] as [string, string | null][]).map(([k, v]) => (
              <div key={k}><dt className="text-xs uppercase tracking-wide text-slate-500">{k}</dt><dd className="mt-0.5 text-slate-900">{v || "—"}</dd></div>
            ))}
          </dl>
        ) : (
          <form onSubmit={save} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div><label className={labelCls}>Full name *</label><input className={inputCls} value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required /></div>
            <div><label className={labelCls}>Arabic name</label><input className={inputCls} dir="rtl" value={form.arabicName} onChange={(e) => setForm({ ...form, arabicName: e.target.value })} /></div>
            <div><label className={labelCls}>Father name</label><input className={inputCls} value={form.fatherName} onChange={(e) => setForm({ ...form, fatherName: e.target.value })} /></div>
            <div><label className={labelCls}>Nationality</label><input className={inputCls} value={form.nationality} onChange={(e) => setForm({ ...form, nationality: e.target.value })} /></div>
            <div><label className={labelCls}>Date of birth</label><input type="date" className={inputCls} value={form.dateOfBirth} onChange={(e) => setForm({ ...form, dateOfBirth: e.target.value })} /></div>
            <div><label className={labelCls}>Email</label><input type="email" className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div><label className={labelCls}>Occupation *</label><select className={inputCls} value={form.occupationId} onChange={(e) => setForm({ ...form, occupationId: e.target.value })} required>{occupations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
            <div><label className={labelCls}>Status</label><select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{["WORKING", "VACATION", "REJOINING", "EXIT"].map((s) => <option key={s}>{s}</option>)}</select></div>
            <div><label className={labelCls}>Joining date</label><input type="date" className={inputCls} value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} /></div>
            <div><label className={labelCls}>Company *</label><select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, projectId: "" })} required>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
            <div><label className={labelCls}>Project</label><select className={inputCls} value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}><option value="">Company level (no project)</option>{companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div><label className={labelCls}>Iqama number</label><input className={inputCls} value={form.iqamaNumber} onChange={(e) => setForm({ ...form, iqamaNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Passport number</label><input className={inputCls} value={form.passportNumber} onChange={(e) => setForm({ ...form, passportNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Border number</label><input className={inputCls} value={form.borderNumber} onChange={(e) => setForm({ ...form, borderNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Visa number</label><input className={inputCls} value={form.visaNumber} onChange={(e) => setForm({ ...form, visaNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Insurance number</label><input className={inputCls} value={form.insuranceNumber} onChange={(e) => setForm({ ...form, insuranceNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Bank</label><input className={inputCls} value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></div>
            <div><label className={labelCls}>Account number</label><input className={inputCls} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value })} /></div>
            <div><label className={labelCls}>IBAN</label><input className={inputCls} value={form.iban} onChange={(e) => setForm({ ...form, iban: e.target.value })} /></div>
            <div><label className={labelCls}>Saudi contact</label><input className={inputCls} value={form.saudiContact} onChange={(e) => setForm({ ...form, saudiContact: e.target.value })} /></div>
            <div><label className={labelCls}>Home country contact</label><input className={inputCls} value={form.homeContact} onChange={(e) => setForm({ ...form, homeContact: e.target.value })} /></div>
            {error && <p className="text-sm text-red-700 md:col-span-3">{error}</p>}
            <div className="flex gap-2 md:col-span-3"><button type="submit" className={btnPrimary}>Save changes</button><button type="button" className={btnSecondary} onClick={() => setEditing(false)}>Cancel</button></div>
          </form>
        )}
      </Card>

      <Card className="mb-5 p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Documents</h2>
        {documents.length === 0 ? (
          <p className="text-sm text-slate-500">No active documents.</p>
        ) : (
          <table className="mb-4 w-full text-left text-sm">
            <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-2 py-2">Type</th><th className="px-2 py-2">Number</th><th className="px-2 py-2">Issued</th><th className="px-2 py-2">Expiry</th><th className="px-2 py-2">State</th><th className="px-2 py-2"></th>
            </tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-2 py-2 font-medium text-slate-900">{d.document_type_label}</td>
                  <td className="px-2 py-2 text-slate-600">{d.document_number || "—"}</td>
                  <td className="px-2 py-2 text-slate-600">{formatDateShort(d.issue_date)}</td>
                  <td className="px-2 py-2 text-slate-600">{formatDateShort(d.expiry_date)}</td>
                  <td className="px-2 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[d.state] || ""}`}>{d.state}{d.days_to_expiry !== null && d.state !== "Expired" ? ` (${d.days_to_expiry}d)` : ""}</span></td>
                  <td className="px-2 py-2 text-right">{canWrite && <button className="text-xs text-slate-500 hover:text-red-700" onClick={async () => await deactivateDoc(d.id)}>Deactivate</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canWrite && (
          <form onSubmit={addDoc} className="grid grid-cols-1 gap-3 md:grid-cols-5">
            <div><label className={labelCls}>Document type *</label><select className={inputCls} value={docForm.documentTypeId} onChange={(e) => setDocForm({ ...docForm, documentTypeId: e.target.value })} required><option value="">Choose…</option>{docTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <div><label className={labelCls}>Document number</label><input className={inputCls} value={docForm.documentNumber} onChange={(e) => setDocForm({ ...docForm, documentNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Issue date</label><input type="date" className={inputCls} value={docForm.issueDate} onChange={(e) => setDocForm({ ...docForm, issueDate: e.target.value })} /></div>
            <div><label className={labelCls}>Expiry date</label><input type="date" className={inputCls} value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} /></div>
            <div className="flex items-end"><button type="submit" className={btnPrimary}>Add document</button></div>
            {docError && <p className="text-sm text-red-700 md:col-span-5">{docError}</p>}
            <p className="text-xs text-slate-500 md:col-span-5">Adding a document of a type already held replaces it — the old one is deactivated and kept in history. Scans attach via the file storage API (owner type EmployeeDocument); a scan-upload button on the document row is deferred to a later chunk.</p>
          </form>
        )}
      </Card>

      <Card className="p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">History</h2>
        {history.length === 0 ? (
          <p className="text-sm text-slate-500">No history yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {history.map((h) => (
              <li key={h.id} className="border-b border-slate-100 pb-2 last:border-0">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">{h.event_type}</span>{" "}
                <span className="text-slate-700">{h.summary}</span>
                <span className="block text-xs text-slate-400">{formatRiyadh(h.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
