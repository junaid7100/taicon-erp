"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Doc {
  id: string; employee_id: string; employee_name: string | null; employee_code: string | null;
  document_type_label: string | null; document_number: string | null;
  issue_date: string | null; expiry_date: string | null; state: string; days_to_expiry: number | null;
}
interface Missing { employee_id: string; employee_code: string; employee_name: string; occupation: string | null; document_type: string }
interface Requirement { id: string; occupation_id: string; occupation: string; document_type_id: string; document_type: string; required: number; notes: string | null }
interface Option { id: string; label: string }

const STATE_STYLE: Record<string, string> = {
  Normal: "bg-teal-50 text-teal-700",
  "Expiring Soon": "bg-amber-50 text-amber-700",
  Urgent: "bg-orange-50 text-orange-700",
  "Expires Today": "bg-red-50 text-red-700",
  Expired: "bg-red-100 text-red-800",
};
const STATES = ["Normal", "Expiring Soon", "Urgent", "Expires Today", "Expired"];

export default function DocumentsPage() {
  const [documents, setDocuments] = useState<Doc[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [reqsLoading, setReqsLoading] = useState(true);
  const [missing, setMissing] = useState<Missing[]>([]);
  const [counts, setCounts] = useState({ total: 0, expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 });
  const [requirements, setRequirements] = useState<Requirement[]>([]);
  const [occupations, setOccupations] = useState<Option[]>([]);
  const [docTypes, setDocTypes] = useState<Option[]>([]);
  const [employees, setEmployees] = useState<{ id: string; full_name: string; employee_code: string }[]>([]);
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  const [state, setState] = useState("");
  const [docForm, setDocForm] = useState({ employeeId: "", documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
  const [reqForm, setReqForm] = useState({ occupationId: "", documentTypeId: "", notes: "" });
  const [error, setError] = useState("");
  const [reqError, setReqError] = useState("");

  const loadDocs = () => {
    const q = new URLSearchParams();
    if (search) q.set("search", search);
    if (state) q.set("state", state);
    setDocsLoading(true);
    fetch(`/api/hr/documents?${q}`).then((r) => r.json()).then((d) => { setDocuments(d.documents || []); setMissing(d.missing || []); setCounts(d.counts || counts); }).catch(() => {}).finally(() => setDocsLoading(false));
  };
  const loadReqs = () => { setReqsLoading(true); fetch("/api/hr/requirements").then((r) => r.json()).then((d) => { setRequirements(d.requirements || []); setOccupations(d.occupations || []); setDocTypes(d.documentTypes || []); }).catch(() => {}).finally(() => setReqsLoading(false)); };

  useEffect(() => { loadDocs(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [search, state]);
  useEffect(() => {
    loadReqs();
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/employees").then((r) => r.json()).then((d) => setEmployees(d.employees || [])).catch(() => {});
  }, []);

  const canWrite = role === "HR" || role === "CHIEF_ADMIN";

  async function addDoc(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch(`/api/employees/${docForm.employeeId}/documents`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(docForm) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not add document"); return; }
    setDocForm({ employeeId: "", documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
    loadDocs();
  }

  async function addReq(e: React.FormEvent) {
    e.preventDefault();
    setReqError("");
    const res = await fetch("/api/hr/requirements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(reqForm) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setReqError(data.error || "Could not add requirement"); return; }
    setReqForm({ occupationId: "", documentTypeId: "", notes: "" });
    loadReqs();
    loadDocs();
  }

  async function removeReq(id: string) {
    await fetch(`/api/hr/requirements/${id}`, { method: "DELETE" });
    loadReqs();
    loadDocs();
  }

  return (
    <div>
      <PageHeader title="Documents" subtitle="Employee documents with issue/expiry dates and 30-day expiry alerts (spec §5.2–§5.3).">
        <Link className={btnSecondary} href="/hr/documents/monthly">Expiry timeline</Link>
        <a className={btnSecondary} href="/api/exports/hr?format=csv&kind=documents">CSV</a>
        <a className={btnSecondary} href="/api/exports/hr?format=xlsx&kind=documents">Excel</a>
        <a className={btnSecondary} href="/api/exports/hr?format=pdf&kind=documents">PDF</a>
      </PageHeader>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-6">
        {([
          ["All documents", counts.total], ["Expired", counts.expired], ["Urgent", counts.urgent],
          ["Expiring soon", counts.expiringSoon], ["Expires today", counts.expiresToday], ["Normal", counts.normal],
        ] as [string, number][]).map(([label, n]) => (
          <Card key={label} className="p-3"><p className="text-xs text-slate-500">{label}</p><p className="text-xl font-bold text-slate-900">{n}</p></Card>
        ))}
      </div>

      {missing.length > 0 && (
        <Card className="mb-5 border-red-200 bg-red-50 p-4">
          <h2 className="text-sm font-semibold text-red-800">Missing required documents ({missing.length})</h2>
          <p className="mt-1 text-xs text-red-600">Spec §5.2 — Working employees whose occupation requires a document they do not hold.</p>
          <ul className="mt-2 space-y-1 text-sm text-red-800">
            {missing.map((m, i) => (
              <li key={i}><Link className="font-medium hover:underline" href={`/hr/employees/${m.employee_id}`}>{m.employee_name} ({m.employee_code})</Link> — {m.document_type} <span className="text-red-500">· {m.occupation || ""}</span></li>
            ))}
          </ul>
        </Card>
      )}

      {canWrite && (
        <Card className="mb-5 p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Add document</h2>
          <form onSubmit={addDoc} className="grid grid-cols-1 gap-3 md:grid-cols-6">
            <div className="md:col-span-2"><label className={labelCls}>Employee *</label><select className={inputCls} value={docForm.employeeId} onChange={(e) => setDocForm({ ...docForm, employeeId: e.target.value })} required><option value="">Choose…</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_code})</option>)}</select></div>
            <div><label className={labelCls}>Document type *</label><select className={inputCls} value={docForm.documentTypeId} onChange={(e) => setDocForm({ ...docForm, documentTypeId: e.target.value })} required><option value="">Choose…</option>{docTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <div><label className={labelCls}>Document number</label><input className={inputCls} value={docForm.documentNumber} onChange={(e) => setDocForm({ ...docForm, documentNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Issue date</label><input type="date" className={inputCls} value={docForm.issueDate} onChange={(e) => setDocForm({ ...docForm, issueDate: e.target.value })} /></div>
            <div><label className={labelCls}>Expiry date</label><input type="date" className={inputCls} value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} /></div>
            <div className="flex items-end"><button type="submit" className={btnPrimary}>Add document</button></div>
            {error && <p className="text-sm text-red-700 md:col-span-6">{error}</p>}
            <p className="text-xs text-slate-500 md:col-span-6">Adding a document of a type already held replaces it — the old one is deactivated and kept in history. Scans attach to a document via the file storage API (owner type EmployeeDocument); a scan-upload button on the document row is deferred to a later chunk.</p>
          </form>
        </Card>
      )}

      <Card className="mb-4 p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <input className={inputCls} placeholder="Search employee name or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={inputCls} value={state} onChange={(e) => setState(e.target.value)}><option value="">All states</option>{STATES.map((s) => <option key={s}>{s}</option>)}</select>
        </div>
      </Card>

      {docsLoading ? (
        <Card className="mb-5 p-6 text-sm text-slate-500">Loading documents…</Card>
      ) : documents.length === 0 ? (
        <Card className="mb-5 p-6 text-sm text-slate-500">No active documents.</Card>
      ) : (
        <Card className="mb-5">
          <table className="w-full text-left text-sm">
            <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-4 py-3">Owner</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Number</th>
              <th className="px-4 py-3">Issued</th><th className="px-4 py-3">Expiry</th><th className="px-4 py-3">State</th>
            </tr></thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="px-4 py-3"><Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${d.employee_id}`}>{d.employee_name}</Link><span className="block text-xs text-slate-500">{d.employee_code}</span></td>
                  <td className="px-4 py-3 text-slate-600">{d.document_type_label}</td>
                  <td className="px-4 py-3 text-slate-600">{d.document_number || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateShort(d.issue_date)}</td>
                  <td className="px-4 py-3 text-slate-600">{formatDateShort(d.expiry_date)}</td>
                  <td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[d.state] || ""}`}>{d.state}{d.days_to_expiry !== null && d.state !== "Expired" ? ` (${d.days_to_expiry}d)` : ""}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="px-4 py-3 text-xs text-slate-500">{documents.length} document{documents.length === 1 ? "" : "s"}</p>
        </Card>
      )}

      <Card className="p-5">
        <h2 className="text-sm font-semibold text-slate-900">Required documents by occupation</h2>
        <p className="mt-1 text-xs text-slate-500">Spec §5.2 — configurable placeholder. Medical Certificate is required for every occupation; the per-occupation list is confirmed by TAICON later. Edit the rules here; missing documents are flagged above.</p>
        {reqsLoading ? (
          <p className="mt-3 text-sm text-slate-500">Loading rules…</p>
        ) : requirements.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No rules yet.</p>
        ) : (
          <table className="mt-3 w-full text-left text-sm">
            <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <th className="px-2 py-2">Occupation</th><th className="px-2 py-2">Required document</th><th className="px-2 py-2">Notes</th><th className="px-2 py-2"></th>
            </tr></thead>
            <tbody>
              {requirements.map((r) => (
                <tr key={r.id} className="border-b border-slate-100 last:border-0">
                  <td className="px-2 py-2 text-slate-900">{r.occupation}</td>
                  <td className="px-2 py-2 text-slate-600">{r.document_type}{r.required ? "" : " (optional)"}</td>
                  <td className="px-2 py-2 text-slate-500">{r.notes || "—"}</td>
                  <td className="px-2 py-2 text-right">{canWrite && <button className="text-xs text-slate-500 hover:text-red-700" onClick={async () => await removeReq(r.id)}>Remove</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {canWrite && (
          <form onSubmit={addReq} className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-4">
            <div><label className={labelCls}>Occupation *</label><select className={inputCls} value={reqForm.occupationId} onChange={(e) => setReqForm({ ...reqForm, occupationId: e.target.value })} required><option value="">Choose…</option>{occupations.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
            <div><label className={labelCls}>Document type *</label><select className={inputCls} value={reqForm.documentTypeId} onChange={(e) => setReqForm({ ...reqForm, documentTypeId: e.target.value })} required><option value="">Choose…</option>{docTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
            <div><label className={labelCls}>Notes</label><input className={inputCls} value={reqForm.notes} onChange={(e) => setReqForm({ ...reqForm, notes: e.target.value })} /></div>
            <div className="flex items-end"><button type="submit" className={btnPrimary}>Add rule</button></div>
            {reqError && <p className="text-sm text-red-700 md:col-span-4">{reqError}</p>}
          </form>
        )}
      </Card>
    </div>
  );
}
