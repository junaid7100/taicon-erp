"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Equipment {
  id: string; equipment_code: string; company_id: string; company_name: string | null;
  project_id: string | null; project_name: string | null; vendor_id: string | null; vendor_name: string | null;
  ownership: string; type_id: string; type_label: string | null; registration_no: string | null;
  capacity: string | null; make: string | null; model: string | null;
  operator_name: string | null; operator_contact: string | null; operator_iqama: string | null;
  operator_licence_no: string | null; operator_licence_expiry: string | null;
  rate_basis: string; monthly_rate: number | null; daily_rate: number | null;
  internal_monthly_cost: number | null; vat_rate: number | null; external_rental: number; is_active: number;
}
interface Doc {
  id: string; document_type_label: string | null; document_number: string | null;
  issue_date: string | null; expiry_date: string | null; expiry_state: string | null; is_active: number;
}
interface Allocation {
  id: string; project_id: string | null; project_name: string | null;
  allocated_from: string; allocated_to: string | null; notes: string | null;
}
interface Option { id: string; label?: string; name?: string; company_id?: string }

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stateBadge = (s: string | null) => {
  if (!s) return <span className="text-slate-400">No expiry</span>;
  const cls = s === "Normal" ? "bg-teal-50 text-teal-800" : s === "Expiring Soon" ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-800";
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${cls}`}>{s}</span>;
};

export default function EquipmentPage() {
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [totals, setTotals] = useState({ equipment: 0, rented: 0, owned: 0 });
  const [types, setTypes] = useState<Option[]>([]);
  const [vendors, setVendors] = useState<Option[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [docTypes, setDocTypes] = useState<Option[]>([]);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ equipment: Equipment; allocations: Allocation[]; documents: Doc[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState({
    companyId: "", typeId: "", ownership: "RENTAL", vendorId: "", registrationNo: "", capacity: "",
    make: "", model: "", operatorName: "", operatorContact: "", operatorIqama: "", operatorLicenceNo: "",
    operatorLicenceExpiry: "", rateBasis: "MONTHLY", monthlyRate: "", dailyRate: "", internalMonthlyCost: "", vatRate: "15",
  });
  const [edit, setEdit] = useState({ monthlyRate: "", dailyRate: "", internalMonthlyCost: "", vatRate: "", rateBasis: "MONTHLY" });
  const [transfer, setTransfer] = useState({ projectId: "", date: new Date().toISOString().slice(0, 10), notes: "" });
  const [docForm, setDocForm] = useState({ documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });

  const canAdmin = role === "ADMIN" || role === "CHIEF_ADMIN";
  const canFinance = role === "FINANCE" || role === "CHIEF_ADMIN";

  const load = () => {
    setLoading(true);
    fetch("/api/equipment").then((r) => r.json()).then((d) => {
      setEquipment(d.equipment || []);
      setTotals(d.totals || { equipment: 0, rented: 0, owned: 0 });
      setTypes(d.types || []);
      setVendors(d.vendors || []);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
    fetch("/api/master-data?type=DOCUMENT_TYPE").then((r) => r.json()).then((d) => setDocTypes(d.values || [])).catch(() => {});
  }, []);

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    fetch(`/api/equipment/${id}`).then((r) => r.json()).then((d) => {
      if (!d.equipment) { setDetail(null); return; }
      setDetail(d);
      setEdit({
        monthlyRate: d.equipment.monthly_rate ?? "", dailyRate: d.equipment.daily_rate ?? "",
        internalMonthlyCost: d.equipment.internal_monthly_cost ?? "", vatRate: d.equipment.vat_rate ?? "",
        rateBasis: d.equipment.rate_basis,
      });
      setTransfer((t) => ({ ...t, projectId: d.equipment.project_id || "" }));
    }).catch(() => {}).finally(() => setDetailLoading(false));
  };

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.typeId) { setError("Choose an equipment type."); return; }
    if (form.ownership === "RENTAL" && !form.vendorId) { setError("A rental equipment needs a vendor (owner)."); return; }
    if (form.ownership === "RENTAL" && form.rateBasis === "MONTHLY" && !(Number(form.monthlyRate) > 0)) { setError("Enter a monthly rate more than 0."); return; }
    if (form.ownership === "RENTAL" && form.rateBasis === "DAILY" && !(Number(form.dailyRate) > 0)) { setError("Enter a daily rate more than 0."); return; }
    if (form.ownership === "COMPANY_OWNED" && !(Number(form.internalMonthlyCost) > 0)) { setError("Enter an internal monthly cost more than 0."); return; }
    const res = await fetch("/api/equipment", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: form.companyId, typeId: form.typeId, ownership: form.ownership,
        vendorId: form.vendorId || undefined, registrationNo: form.registrationNo, capacity: form.capacity,
        make: form.make, model: form.model, operatorName: form.operatorName, operatorContact: form.operatorContact,
        operatorIqama: form.operatorIqama, operatorLicenceNo: form.operatorLicenceNo,
        operatorLicenceExpiry: form.operatorLicenceExpiry || undefined, rateBasis: form.rateBasis,
        monthlyRate: form.monthlyRate === "" ? undefined : Number(form.monthlyRate),
        dailyRate: form.dailyRate === "" ? undefined : Number(form.dailyRate),
        internalMonthlyCost: form.internalMonthlyCost === "" ? undefined : Number(form.internalMonthlyCost),
        vatRate: form.vatRate === "" ? undefined : Number(form.vatRate),
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Registered ${d.equipment?.equipment_code}${d.equipment?.registration_no ? ` (${d.equipment.registration_no})` : ""}.`);
    setForm((f) => ({ ...f, typeId: "", vendorId: "", registrationNo: "", capacity: "", make: "", model: "", operatorName: "", operatorContact: "", operatorIqama: "", operatorLicenceNo: "", operatorLicenceExpiry: "", monthlyRate: "", dailyRate: "", internalMonthlyCost: "" }));
    load();
  };

  const saveRates = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    const res = await fetch(`/api/equipment/${detail.equipment.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rateBasis: edit.rateBasis,
        monthlyRate: edit.monthlyRate === "" ? null : Number(edit.monthlyRate),
        dailyRate: edit.dailyRate === "" ? null : Number(edit.dailyRate),
        internalMonthlyCost: edit.internalMonthlyCost === "" ? null : Number(edit.internalMonthlyCost),
        vatRate: edit.vatRate === "" ? null : Number(edit.vatRate),
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save rates."); return; }
    setNotice("Commercial rates updated (Finance).");
    openDetail(detail.equipment.id);
    load();
  };

  const doTransfer = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    const res = await fetch(`/api/equipment/${detail.equipment.id}/transfer`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: transfer.projectId || undefined, date: transfer.date, notes: transfer.notes }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not transfer."); return; }
    setNotice(`Transferred to ${transfer.projectId ? "the selected project" : "company level"}. The record was not duplicated — the transfer is allocation history.`);
    openDetail(detail.equipment.id);
    load();
  };

  const addDoc = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    if (!docForm.documentTypeId) { setError("Choose a document type."); return; }
    const res = await fetch(`/api/equipment/${detail.equipment.id}/documents`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(docForm),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not add the document."); return; }
    setNotice("Compliance document added. Expiry alerts use the 30-day rule.");
    setDocForm({ documentTypeId: "", documentNumber: "", issueDate: "", expiryDate: "" });
    openDetail(detail.equipment.id);
  };

  return (
    <div>
      <PageHeader title="Equipment" subtitle="Rental or company-owned equipment register (spec §9.1). Transfers never duplicate the record — they are allocation history.">
        <Link className={btnSecondary} href="/equipment/attendance">Attendance</Link>
        <Link className={btnSecondary} href="/equipment/timesheets">Timesheets</Link>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Card className="p-4"><p className="text-xs text-slate-500">Equipment</p><p className="text-2xl font-bold text-slate-900">{totals.equipment}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Rented</p><p className="text-2xl font-bold text-slate-900">{totals.rented}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Company-owned</p><p className="text-2xl font-bold text-slate-900">{totals.owned}</p></Card>
      </div>

      {canAdmin && (
        <Card className="mb-5 p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Register equipment</h2>
          <div className="grid gap-3 md:grid-cols-3">
            <div><label className={labelCls}>Company</label>
              <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
            <div><label className={labelCls}>Type</label>
              <select className={inputCls} value={form.typeId} onChange={(e) => setForm({ ...form, typeId: e.target.value })}>
                <option value="">Choose a type…</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select></div>
            <div><label className={labelCls}>Ownership</label>
              <select className={inputCls} value={form.ownership} onChange={(e) => setForm({ ...form, ownership: e.target.value })}>
                <option value="RENTAL">Rental</option>
                <option value="COMPANY_OWNED">Company-owned</option>
              </select></div>
            <div><label className={labelCls}>Registration / vehicle no.</label>
              <input className={inputCls} value={form.registrationNo} onChange={(e) => setForm({ ...form, registrationNo: e.target.value })} /></div>
            <div><label className={labelCls}>Capacity / specification</label>
              <input className={inputCls} value={form.capacity} onChange={(e) => setForm({ ...form, capacity: e.target.value })} placeholder="e.g. 130T" /></div>
            <div><label className={labelCls}>Vendor / owner {form.ownership === "RENTAL" ? "(required for rental)" : "(none — company-owned)"}</label>
              <select className={inputCls} value={form.vendorId} onChange={(e) => setForm({ ...form, vendorId: e.target.value })} disabled={form.ownership !== "RENTAL"}>
                <option value="">Choose a vendor…</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select></div>
            <div><label className={labelCls}>Make</label><input className={inputCls} value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} /></div>
            <div><label className={labelCls}>Model</label><input className={inputCls} value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} /></div>
            <div><label className={labelCls}>Operator / driver name</label><input className={inputCls} value={form.operatorName} onChange={(e) => setForm({ ...form, operatorName: e.target.value })} /></div>
            <div><label className={labelCls}>Operator contact</label><input className={inputCls} value={form.operatorContact} onChange={(e) => setForm({ ...form, operatorContact: e.target.value })} /></div>
            <div><label className={labelCls}>Operator Iqama</label><input className={inputCls} value={form.operatorIqama} onChange={(e) => setForm({ ...form, operatorIqama: e.target.value })} /></div>
            <div><label className={labelCls}>Operator licence / TUV no.</label><input className={inputCls} value={form.operatorLicenceNo} onChange={(e) => setForm({ ...form, operatorLicenceNo: e.target.value })} /></div>
            <div><label className={labelCls}>Licence / TUV expiry</label><input type="date" className={inputCls} value={form.operatorLicenceExpiry} onChange={(e) => setForm({ ...form, operatorLicenceExpiry: e.target.value })} /></div>
            {form.ownership === "RENTAL" ? (
              <>
                <div><label className={labelCls}>Commercial rule</label>
                  <select className={inputCls} value={form.rateBasis} onChange={(e) => setForm({ ...form, rateBasis: e.target.value })}>
                    <option value="MONTHLY">Monthly rate</option>
                    <option value="DAILY">Daily rate</option>
                  </select></div>
                {form.rateBasis === "MONTHLY"
                  ? <div><label className={labelCls}>Monthly rent (SAR)</label><input type="number" min="0" className={inputCls} value={form.monthlyRate} onChange={(e) => setForm({ ...form, monthlyRate: e.target.value })} /></div>
                  : <div><label className={labelCls}>Daily rate (SAR)</label><input type="number" min="0" className={inputCls} value={form.dailyRate} onChange={(e) => setForm({ ...form, dailyRate: e.target.value })} /></div>}
                <div><label className={labelCls}>VAT rate % (rent)</label><input type="number" min="0" className={inputCls} value={form.vatRate} onChange={(e) => setForm({ ...form, vatRate: e.target.value })} /></div>
              </>
            ) : (
              <div><label className={labelCls}>Internal monthly cost (SAR) — spec §11</label><input type="number" min="0" className={inputCls} value={form.internalMonthlyCost} onChange={(e) => setForm({ ...form, internalMonthlyCost: e.target.value })} /></div>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-500">Rates are Finance-owned: Admin registers the asset, Finance sets or changes the rates on the detail card below.</p>
          <button className={`${btnPrimary} mt-3`} onClick={submit}>Register equipment</button>
        </Card>
      )}

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Register</h2>
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : equipment.length === 0 ? <p className="text-sm text-slate-500">No equipment registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Registration</th><th className="py-2 pr-3">Type</th>
                <th className="py-2 pr-3">Ownership</th><th className="py-2 pr-3">Vendor / Project</th><th className="py-2 pr-3">Operator</th>
                <th className="py-2 pr-3">Rate / cost</th><th className="py-2"></th>
              </tr></thead>
              <tbody>
                {equipment.map((e) => (
                  <tr key={e.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3 font-medium">{e.equipment_code}</td>
                    <td className="py-2 pr-3">{e.registration_no || "—"}</td>
                    <td className="py-2 pr-3">{e.type_label || "—"}</td>
                    <td className="py-2 pr-3">{e.ownership === "RENTAL" ? "Rental" : "Company-owned"}{e.external_rental === 1 ? " · rented out" : ""}</td>
                    <td className="py-2 pr-3">{e.vendor_name || "—"}<br /><span className="text-xs text-slate-500">{e.project_name || "Company level"}</span></td>
                    <td className="py-2 pr-3">{e.operator_name || "—"}</td>
                    <td className="py-2 pr-3">{e.ownership === "RENTAL"
                      ? (e.rate_basis === "MONTHLY" ? `${sar(e.monthly_rate)} / month` : `${sar(e.daily_rate)} / day`)
                      : `${sar(e.internal_monthly_cost)} / month (internal)`}</td>
                    <td className="py-2 text-right"><button className={btnSecondary} onClick={() => openDetail(e.id)}>Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex gap-2">
          <a className={btnSecondary} href="/api/exports/equipment?format=csv&kind=register">Register CSV</a>
          <a className={btnSecondary} href="/api/exports/equipment?format=xlsx&kind=register">Register Excel</a>
          <a className={btnSecondary} href="/api/exports/equipment?format=pdf&kind=register">Register PDF</a>
        </div>
      </Card>

      {detail && (
        <Card className="mb-5 p-4">
          <h2 className="mb-1 text-sm font-semibold text-slate-900">{detail.equipment.equipment_code} — {detail.equipment.type_label} {detail.equipment.registration_no ? `(${detail.equipment.registration_no})` : ""}</h2>
          <p className="mb-3 text-xs text-slate-500">
            {detail.equipment.capacity || ""}{detail.equipment.make ? ` · ${detail.equipment.make}` : ""}{detail.equipment.model ? ` ${detail.equipment.model}` : ""}
            {detail.equipment.operator_name ? ` · Operator: ${detail.equipment.operator_name}` : ""}
            {detail.equipment.operator_licence_expiry ? ` · Licence/TUV expires ${formatDateShort(detail.equipment.operator_licence_expiry)}` : ""}
          </p>
          {detailLoading && <p className="text-sm text-slate-500">Loading…</p>}

          {canFinance && (
            <div className="mb-4 rounded border border-slate-200 p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Commercial rates (Finance)</h3>
              <div className="grid gap-3 md:grid-cols-5">
                <div><label className={labelCls}>Rate basis</label>
                  <select className={inputCls} value={edit.rateBasis} onChange={(e) => setEdit({ ...edit, rateBasis: e.target.value })}>
                    <option value="MONTHLY">Monthly</option><option value="DAILY">Daily</option>
                  </select></div>
                <div><label className={labelCls}>Monthly rent (SAR)</label><input type="number" min="0" className={inputCls} value={edit.monthlyRate} onChange={(e) => setEdit({ ...edit, monthlyRate: e.target.value })} /></div>
                <div><label className={labelCls}>Daily rate (SAR)</label><input type="number" min="0" className={inputCls} value={edit.dailyRate} onChange={(e) => setEdit({ ...edit, dailyRate: e.target.value })} /></div>
                <div><label className={labelCls}>Internal monthly cost (SAR)</label><input type="number" min="0" className={inputCls} value={edit.internalMonthlyCost} onChange={(e) => setEdit({ ...edit, internalMonthlyCost: e.target.value })} /></div>
                <div><label className={labelCls}>VAT rate %</label><input type="number" min="0" className={inputCls} value={edit.vatRate} onChange={(e) => setEdit({ ...edit, vatRate: e.target.value })} /></div>
              </div>
              <button className={`${btnPrimary} mt-3`} onClick={saveRates}>Save rates</button>
            </div>
          )}

          {canAdmin && (
            <div className="mb-4 rounded border border-slate-200 p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Transfer (Admin) — allocation history, never a duplicate record</h3>
              <div className="grid gap-3 md:grid-cols-3">
                <div><label className={labelCls}>Project</label>
                  <select className={inputCls} value={transfer.projectId} onChange={(e) => setTransfer({ ...transfer, projectId: e.target.value })}>
                    <option value="">Company level</option>
                    {projects.filter((p) => p.company_id === detail.equipment.company_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select></div>
                <div><label className={labelCls}>From date</label><input type="date" className={inputCls} value={transfer.date} onChange={(e) => setTransfer({ ...transfer, date: e.target.value })} /></div>
                <div><label className={labelCls}>Notes</label><input className={inputCls} value={transfer.notes} onChange={(e) => setTransfer({ ...transfer, notes: e.target.value })} /></div>
              </div>
              <button className={`${btnPrimary} mt-3`} onClick={doTransfer}>Transfer</button>
              <h4 className="mb-2 mt-4 text-xs font-semibold text-slate-700">Allocation history</h4>
              {detail.allocations.length === 0 ? <p className="text-sm text-slate-500">No allocations yet.</p> : (
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1 pr-3">Project</th><th className="py-1 pr-3">From</th><th className="py-1 pr-3">To</th><th className="py-1">Notes</th></tr></thead>
                  <tbody>{detail.allocations.map((a) => (
                    <tr key={a.id} className="border-t border-slate-100">
                      <td className="py-1 pr-3">{a.project_name || "Company level"}</td>
                      <td className="py-1 pr-3">{formatDateShort(a.allocated_from)}</td>
                      <td className="py-1 pr-3">{a.allocated_to ? formatDateShort(a.allocated_to) : "Current"}</td>
                      <td className="py-1">{a.notes || "—"}</td>
                    </tr>
                  ))}</tbody>
                </table>
              )}
            </div>
          )}

          <div className="rounded border border-slate-200 p-3">
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Compliance documents (inspection, insurance, Fahas, TUV — 30-day expiry alerts)</h3>
            {detail.documents.length === 0 ? <p className="text-sm text-slate-500">No compliance documents yet.</p> : (
              <table className="mb-3 w-full text-sm">
                <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1 pr-3">Document</th><th className="py-1 pr-3">Number</th><th className="py-1 pr-3">Issue</th><th className="py-1 pr-3">Expiry</th><th className="py-1">State</th></tr></thead>
                <tbody>{detail.documents.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100">
                    <td className="py-1 pr-3">{d.document_type_label}</td>
                    <td className="py-1 pr-3">{d.document_number || "—"}</td>
                    <td className="py-1 pr-3">{formatDateShort(d.issue_date)}</td>
                    <td className="py-1 pr-3">{formatDateShort(d.expiry_date)}</td>
                    <td className="py-1">{stateBadge(d.expiry_state)}{d.is_active === 0 ? " · replaced" : ""}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
            {canAdmin && (
              <div className="grid gap-3 md:grid-cols-4">
                <div><label className={labelCls}>Document type</label>
                  <select className={inputCls} value={docForm.documentTypeId} onChange={(e) => setDocForm({ ...docForm, documentTypeId: e.target.value })}>
                    <option value="">Choose a type…</option>
                    {docTypes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
                  </select></div>
                <div><label className={labelCls}>Number</label><input className={inputCls} value={docForm.documentNumber} onChange={(e) => setDocForm({ ...docForm, documentNumber: e.target.value })} /></div>
                <div><label className={labelCls}>Issue date</label><input type="date" className={inputCls} value={docForm.issueDate} onChange={(e) => setDocForm({ ...docForm, issueDate: e.target.value })} /></div>
                <div><label className={labelCls}>Expiry date</label><input type="date" className={inputCls} value={docForm.expiryDate} onChange={(e) => setDocForm({ ...docForm, expiryDate: e.target.value })} /></div>
              </div>
            )}
            {canAdmin && <button className={`${btnPrimary} mt-3`} onClick={addDoc}>Add document</button>}
            <p className="mt-2 text-xs text-slate-500">Adding a document of a type that already has one replaces it (the old one stays in history). “Inspection” and “Fahas” types are added by Chief Admin in Master Data when TAICON confirms them.</p>
          </div>
        </Card>
      )}
    </div>
  );
}
