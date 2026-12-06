"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Company { id: string; name: string; legalName: string | null; status: string; bankInfo: string | null; taxInfo: string | null; registrationInfo: string | null }

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ name: "", legalName: "", status: "ACTIVE", bankInfo: "", taxInfo: "", registrationInfo: "" });
  const [error, setError] = useState("");

  const load = () => fetch("/api/companies").then((r) => r.json()).then((d) => setCompanies(d.companies || [])).catch(() => {}).finally(() => setLoading(false));
  useEffect(() => {
    load();
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/companies", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not create company"); return; }
    setShowForm(false);
    setForm({ name: "", legalName: "", status: "ACTIVE", bankInfo: "", taxInfo: "", registrationInfo: "" });
    load();
  }

  return (
    <div>
      <PageHeader title="Companies" subtitle={loading ? "Loading companies…" : `${companies.length} ${companies.length === 1 ? "company" : "companies"} — this rebuild seeds TAICON only. BTIC and Island are in the model, not seeded.`} >
        {role === "CHIEF_ADMIN" && <button className={btnPrimary} onClick={() => setShowForm(!showForm)}>Add company</button>}
      </PageHeader>
      {showForm && (
        <Card className="mb-5 p-5">
          <form onSubmit={create} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div><label className={labelCls}>Name *</label><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></div>
            <div><label className={labelCls}>Legal name</label><input className={inputCls} value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} /></div>
            <div>
              <label className={labelCls}>Status</label>
              <select className={inputCls} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {["ACTIVE", "ON_HOLD", "COMPLETED", "INACTIVE"].map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
            <div><label className={labelCls}>Bank information</label><input className={inputCls} value={form.bankInfo} onChange={(e) => setForm({ ...form, bankInfo: e.target.value })} /></div>
            <div><label className={labelCls}>Tax information</label><input className={inputCls} value={form.taxInfo} onChange={(e) => setForm({ ...form, taxInfo: e.target.value })} /></div>
            <div><label className={labelCls}>Registration information</label><input className={inputCls} value={form.registrationInfo} onChange={(e) => setForm({ ...form, registrationInfo: e.target.value })} /></div>
            {error && <p className="text-sm text-red-700 md:col-span-2">{error}</p>}
            <div className="flex gap-2 md:col-span-2">
              <button type="submit" className={btnPrimary}>Create company</button>
              <button type="button" className={btnSecondary} onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading companies…</Card>
      ) : companies.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No companies yet. Add the first company to get started.</Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {companies.map((c) => (
            <Card key={c.id} className="p-5">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold text-slate-900">{c.name}</h2>
                <span className="rounded-full bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-700">{c.status}</span>
              </div>
              {c.legalName && <p className="mt-1 text-sm text-slate-500">{c.legalName}</p>}
              <dl className="mt-3 space-y-1 text-sm text-slate-600">
                {c.bankInfo && <div>Bank: {c.bankInfo}</div>}
                {c.taxInfo && <div>Tax: {c.taxInfo}</div>}
                {c.registrationInfo && <div>Registration: {c.registrationInfo}</div>}
              </dl>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
