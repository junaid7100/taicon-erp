"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface CompanyDocument {
  id: string; company_id: string; company_name: string | null; document_type_id: string; document_type_label: string | null;
  document_number: string | null; issue_date: string | null; expiry_date: string | null; file_id: string | null;
  is_active: number; expiry_state: string | null; days_to_expiry: number | null;
}
interface Option { id: string; name: string }

const stateColor = (state: string | null) => {
  switch (state) {
    case "Expired": return "font-medium text-red-700";
    case "Urgent": return "font-medium text-orange-700";
    case "Expires Today": return "font-medium text-amber-700";
    case "Expiring Soon": return "font-medium text-amber-700";
    default: return "text-teal-700";
  }
};

export default function CompanyDocumentsPage() {
  const [documents, setDocuments] = useState<CompanyDocument[]>([]);
  const [counts, setCounts] = useState({ total: 0, expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [documentTypes, setDocumentTypes] = useState<Option[]>([]);
  const [stateFilter, setStateFilter] = useState("");
  const [companyFilter, setCompanyFilter] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ companyId: "", documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
  const [editing, setEditing] = useState<{ id: string; documentNumber: string; issueDate: string; expiryDate: string } | null>(null);

  const canWrite = role === "ADMIN" || role === "CHIEF_ADMIN";

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (stateFilter) q.set("state", stateFilter);
    if (companyFilter) q.set("companyId", companyFilter);
    if (showInactive) q.set("includeInactive", "1");
    fetch(`/api/company/documents?${q}`).then((r) => r.json()).then((d) => {
      setDocuments(d.documents || []);
      setCounts(d.counts || { total: 0, expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 });
      setCompanies(d.companies || []);
      setDocumentTypes(d.documentTypes || []);
      if (d.companies?.[0] && !form.companyId) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [stateFilter, companyFilter, showInactive]);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
  }, []);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.documentTypeId) { setError("Choose a document type."); return; }
    const res = await fetch("/api/company/documents", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: form.companyId, documentTypeId: form.documentTypeId, documentNumber: form.documentNumber || undefined, issueDate: form.issueDate || undefined, expiryDate: form.expiryDate || undefined }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save the document."); return; }
    setNotice(`Added ${d.document?.document_type_label || "document"} for ${d.document?.company_name || "the company"}${d.document?.expiry_date ? `, expiring ${d.document.expiry_date}` : ""}. If a document of this type already existed, it was replaced (deactivated, never deleted).`);
    setForm({ ...form, documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
    load();
  };

  const saveEdit = async () => {
    if (!editing) return;
    setError(""); setNotice("");
    const res = await fetch(`/api/company/documents/${editing.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ documentNumber: editing.documentNumber, issueDate: editing.issueDate || null, expiryDate: editing.expiryDate || null }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not update the document."); return; }
    setNotice("Document updated.");
    setEditing(null);
    load();
  };

  const deactivate = async (doc: CompanyDocument) => {
    setError(""); setNotice("");
    const res = await fetch(`/api/company/documents/${doc.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: false }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not deactivate the document."); return; }
    setNotice(`${doc.document_type_label} for ${doc.company_name} deactivated.`);
    load();
  };

  return (
    <div>
      <PageHeader title="Company documents" subtitle="Company document register (spec §4): CR, Zakat, GOSI, Saudization, Chamber, Tax, National Address, Bank, VAT — plus any future type added in Master Data. Expiry uses the 30-day engine: Normal, Expiring Soon (within 30 days), Urgent (within 7 days), Expires Today, Expired.">
        <a className={btnSecondary} href="/api/exports/company-documents?format=csv">CSV</a>
        <a className={btnSecondary} href="/api/exports/company-documents?format=xlsx">Excel</a>
        <a className={btnSecondary} href="/api/exports/company-documents?format=pdf">PDF</a>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 grid grid-cols-3 gap-3 md:grid-cols-6">
        <Card className="p-4"><p className="text-xs text-slate-500">Total</p><p className="text-2xl font-bold text-slate-900">{counts.total}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Normal</p><p className="text-2xl font-bold text-teal-700">{counts.normal}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Expiring soon</p><p className="text-2xl font-bold text-amber-700">{counts.expiringSoon}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Urgent</p><p className="text-2xl font-bold text-orange-700">{counts.urgent}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Expires today</p><p className="text-2xl font-bold text-amber-700">{counts.expiresToday}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Expired</p><p className="text-2xl font-bold text-red-700">{counts.expired}</p></Card>
      </div>

      {canWrite && (
        <Card className="mb-5 p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Add a company document</h2>
          <p className="mb-3 text-xs text-slate-500">Adding a document of a type that already has an active one replaces it — the old row is deactivated, never deleted. File attachment is recorded on the document detail (Chunk 9 import covers bulk file attachment).</p>
          <div className="grid gap-3 md:grid-cols-3">
            <div>
              <label className={labelCls}>Company</label>
              <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                <option value="">Choose company…</option>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className={labelCls}>Document type</label>
              <select className={inputCls} value={form.documentTypeId} onChange={(e) => setForm({ ...form, documentTypeId: e.target.value })}>
                <option value="">Choose type…</option>
                {documentTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div><label className={labelCls}>Document number</label><input className={inputCls} value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} /></div>
            <div><label className={labelCls}>Issue date</label><input type="date" className={inputCls} value={form.issueDate} onChange={(e) => setForm({ ...form, issueDate: e.target.value })} /></div>
            <div><label className={labelCls}>Expiry date</label><input type="date" className={inputCls} value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} /></div>
          </div>
          <button className={`${btnPrimary} mt-4`} onClick={submit}>Add document</button>
        </Card>
      )}
      {!canWrite && role && (
        <Card className="mb-5 p-4 text-sm text-slate-500">You can view the register. Only Admin and Chief Admin add or edit company documents.</Card>
      )}

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyFilter} onChange={(e) => setCompanyFilter(e.target.value)}>
              <option value="">All companies</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Expiry state</label>
            <select className={inputCls} value={stateFilter} onChange={(e) => setStateFilter(e.target.value)}>
              <option value="">All states</option>
              <option value="Normal">Normal</option>
              <option value="Expiring Soon">Expiring Soon</option>
              <option value="Urgent">Urgent</option>
              <option value="Expires Today">Expires Today</option>
              <option value="Expired">Expired</option>
            </select>
          </div>
          <div className="flex items-end gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
              Show replaced (inactive) documents
            </label>
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : documents.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No company documents match these filters.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[800px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Company</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Number</th>
                <th className="px-4 py-3">Issued</th><th className="px-4 py-3">Expiry</th><th className="px-4 py-3">State</th><th className="px-4 py-3">Days left</th><th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {documents.map((d) => (
                <tr key={d.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">{d.company_name || "—"}</td>
                  <td className="px-4 py-3 font-medium">{d.document_type_label || "—"}</td>
                  <td className="px-4 py-3">
                    {editing?.id === d.id ? (
                      <input className={inputCls} value={editing.documentNumber} onChange={(e) => setEditing({ ...editing, documentNumber: e.target.value })} />
                    ) : d.document_number || "—"}
                  </td>
                  <td className="px-4 py-3">
                    {editing?.id === d.id ? (
                      <input type="date" className={inputCls} value={editing.issueDate} onChange={(e) => setEditing({ ...editing, issueDate: e.target.value })} />
                    ) : d.issue_date ? formatDateShort(d.issue_date) : "—"}
                  </td>
                  <td className="px-4 py-3">
                    {editing?.id === d.id ? (
                      <input type="date" className={inputCls} value={editing.expiryDate} onChange={(e) => setEditing({ ...editing, expiryDate: e.target.value })} />
                    ) : d.expiry_date ? formatDateShort(d.expiry_date) : "—"}
                  </td>
                  <td className="px-4 py-3"><span className={stateColor(d.expiry_state)}>{d.expiry_state || "—"}</span>{d.is_active === 0 && <p className="text-xs text-slate-500">Replaced</p>}</td>
                  <td className="px-4 py-3">{d.days_to_expiry === null ? "—" : d.days_to_expiry < 0 ? `${Math.abs(d.days_to_expiry)} days overdue` : `${d.days_to_expiry} days`}</td>
                  <td className="px-4 py-3">
                    {canWrite && d.is_active === 1 && (
                      editing?.id === d.id ? (
                        <span className="flex gap-2">
                          <button className={btnPrimary} onClick={saveEdit}>Save</button>
                          <button className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>
                        </span>
                      ) : (
                        <span className="flex gap-2">
                          <button className={btnSecondary} onClick={() => setEditing({ id: d.id, documentNumber: d.document_number || "", issueDate: d.issue_date || "", expiryDate: d.expiry_date || "" })}>Edit</button>
                          <button className={btnSecondary} onClick={async () => await deactivate(d)}>Deactivate</button>
                        </span>
                      )
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
