"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Store {
  id: string; name: string; company_name: string | null; project_id: string | null;
  project_name: string | null; location: string | null; is_active: number;
}
interface Option { id: string; name?: string }

export default function StoresPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [totals, setTotals] = useState({ stores: 0, active: 0 });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ companyId: "", projectId: "", name: "", location: "" });

  const load = () => {
    setLoading(true);
    fetch("/api/inventory/stores?includeInactive=1").then((r) => r.json()).then((d) => {
      setStores(d.stores || []);
      setTotals(d.totals || { stores: 0, active: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.name.trim()) { setError("Enter a store name."); return; }
    const res = await fetch("/api/inventory/stores", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: form.companyId, projectId: form.projectId || undefined, name: form.name, location: form.location }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Store ${form.name} added.`);
    setForm((f) => ({ ...f, projectId: "", name: "", location: "" }));
    load();
  };

  const toggleActive = async (store: Store) => {
    await fetch(`/api/inventory/stores/${store.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !store.is_active }),
    });
    load();
  };

  return (
    <div>
      <PageHeader title="Stores" subtitle="Stores by company and project. A store with no project is company level." />
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading stores…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-2">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Stores</div><div className="text-2xl font-bold">{totals.stores}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Active</div><div className="text-2xl font-bold">{totals.active}</div></Card>
          </div>
          {error && <Card className="mb-4 border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</Card>}
          {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">{notice}</Card>}
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Add store</h2>
            <div className="grid gap-3 md:grid-cols-4">
              <div><label className={labelCls}>Company</label>
                <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Project (optional)</label>
                <select className={inputCls} value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
                  <option value="">Company level</option>
                  {projects.filter((p) => !form.companyId || (p as unknown as { company_id: string }).company_id === form.companyId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Name</label>
                <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Hail Store" /></div>
              <div><label className={labelCls}>Location</label>
                <input className={inputCls} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Hail" /></div>
            </div>
            <button className={`${btnPrimary} mt-4`} onClick={submit}>Add store</button>
          </Card>
          <Card className="p-4">
            {stores.length === 0 ? (
              <p className="text-sm text-slate-500">No stores yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Store</th><th className="py-2 pr-2">Company</th>
                      <th className="py-2 pr-2">Project</th><th className="py-2 pr-2">Location</th>
                      <th className="py-2">Status</th><th className="py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {stores.map((s) => (
                      <tr key={s.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">{s.name}</td>
                        <td className="py-2 pr-2">{s.company_name ?? "—"}</td>
                        <td className="py-2 pr-2">{s.project_name ?? "Company level"}</td>
                        <td className="py-2 pr-2">{s.location ?? "—"}</td>
                        <td className="py-2">{s.is_active ? <span className="rounded bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">Active</span> : <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Inactive</span>}</td>
                        <td className="py-2 text-right"><button className={btnSecondary} onClick={async () => await toggleActive(s)}>{s.is_active ? "Deactivate" : "Reactivate"}</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
