"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Project { id: string; company_id: string; name: string; code: string; location: string | null; status: string }
interface Company { id: string; name: string }

export default function ProjectsPage() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [role, setRole] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ companyId: "", name: "", code: "", location: "", startDate: "", scope: "", mainContractor: "", contractNo: "", status: "ACTIVE" });
  const [error, setError] = useState("");

  const load = () => {
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: f.companyId || d.companies[0].id })); }).catch(() => {});
  };
  useEffect(() => {
    load();
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/projects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not create project"); return; }
    setShowForm(false);
    setForm({ companyId: form.companyId, name: "", code: "", location: "", startDate: "", scope: "", mainContractor: "", contractNo: "", status: "ACTIVE" });
    load();
  }

  return (
    <div>
      <PageHeader title="Projects" subtitle="A project belongs to exactly one legal company.">
        {role === "CHIEF_ADMIN" && <button className={btnPrimary} onClick={() => setShowForm(!showForm)}>Add project</button>}
      </PageHeader>
      {showForm && (
        <Card className="mb-5 p-5">
          <form onSubmit={create} className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className={labelCls}>Company *</label>
              <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })} required>
                {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div><label className={labelCls}>Project name *</label><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></div>
            <div><label className={labelCls}>Code *</label><input className={inputCls} value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} required /></div>
            <div><label className={labelCls}>Location</label><input className={inputCls} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></div>
            <div><label className={labelCls}>Start date</label><input type="date" className={inputCls} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
            <div><label className={labelCls}>Main contractor</label><input className={inputCls} value={form.mainContractor} onChange={(e) => setForm({ ...form, mainContractor: e.target.value })} /></div>
            <div><label className={labelCls}>Contract no.</label><input className={inputCls} value={form.contractNo} onChange={(e) => setForm({ ...form, contractNo: e.target.value })} /></div>
            <div><label className={labelCls}>Scope</label><input className={inputCls} value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })} /></div>
            {error && <p className="text-sm text-red-700 md:col-span-2">{error}</p>}
            <div className="flex gap-2 md:col-span-2">
              <button type="submit" className={btnPrimary}>Create project</button>
              <button type="button" className={btnSecondary} onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}
      {projects.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No projects yet.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs uppercase text-slate-400"><th className="px-4 py-3">Project</th><th className="px-4 py-3">Code</th><th className="px-4 py-3">Location</th><th className="px-4 py-3">Status</th></tr></thead>
            <tbody>
              {projects.map((p) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="px-4 py-3 font-medium text-slate-800">{p.name}</td>
                  <td className="px-4 py-3 text-slate-600">{p.code}</td>
                  <td className="px-4 py-3 text-slate-600">{p.location || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{p.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
