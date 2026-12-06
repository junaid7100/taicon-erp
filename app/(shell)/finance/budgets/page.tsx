"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, HBarChart } from "@/components/charts";

interface BudgetComparisonRow {
  id: string; company_id: string; company_name: string | null; project_id: string | null; project_name: string | null;
  category_id: string; category_label: string | null; category_type: string | null;
  month: string; amount: number; actual: number; variance: number; utilisation: number | null; overBudget: boolean;
}
interface Option { id: string; name: string }
interface Category { id: string; label: string; type: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function BudgetsPage() {
  const [month, setMonth] = useState("2026-12");
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [rows, setRows] = useState<BudgetComparisonRow[]>([]);
  const [totals, setTotals] = useState({ budget: 0, actual: 0, variance: 0 });
  const [label, setLabel] = useState("");
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ companyId: "", projectId: "", categoryId: "", month: "2026-12", amount: "" });
  const [editing, setEditing] = useState<{ id: string; amount: string; month: string } | null>(null);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ month });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    fetch(`/api/finance/budgets?${q}`).then((r) => r.json()).then((d) => {
      setRows(d.rows || []);
      setTotals(d.totals || { budget: 0, actual: 0, variance: 0 });
      setLabel(d.label || month);
      setCompanies(d.companies || []);
      setProjects(d.projects || []);
      setCategories(d.categories || []);
      if (d.companies?.[0] && !form.companyId) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month, companyId, projectId]);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.categoryId) { setError("Choose a category."); return; }
    if (!form.amount || Number(form.amount) < 0) { setError("Enter a budget amount of 0 or more."); return; }
    const res = await fetch("/api/finance/budgets", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ companyId: form.companyId, projectId: form.projectId || undefined, categoryId: form.categoryId, month: form.month, amount: Number(form.amount) }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save the budget."); return; }
    setNotice(`Budget of ${sar(Number(form.amount))} set for ${d.budget?.category_label || "the category"} in ${form.month}.`);
    setForm({ ...form, categoryId: "", amount: "" });
    load();
  };

  const saveEdit = async () => {
    if (!editing) return;
    setError(""); setNotice("");
    if (!editing.amount || Number(editing.amount) < 0) { setError("Enter a budget amount of 0 or more."); return; }
    const res = await fetch(`/api/finance/budgets/${editing.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amount: Number(editing.amount), month: editing.month }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not update the budget."); return; }
    setNotice(`Budget updated to ${sar(Number(editing.amount))}.`);
    setEditing(null);
    load();
  };

  return (
    <div>
      <PageHeader title="Budgets" subtitle="Budget vs actual, per company or project, category and month (spec §14). Actuals come from the ledger view — the same money-out events the ledger shows.">
        <Link className={btnSecondary} href="/finance/ledger">Money in / out</Link>
        <a className={btnSecondary} href={`/api/exports/finance?format=csv&kind=budgets&month=${month}`}>CSV</a>
        <a className={btnSecondary} href={`/api/exports/finance?format=xlsx&kind=budgets&month=${month}`}>Excel</a>
        <a className={btnSecondary} href={`/api/exports/finance?format=pdf&kind=budgets&month=${month}`}>PDF</a>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Budget vs actual" subtitle="Selected month, SAR" empty={rows.length === 0}>
          <HBarChart money data={rows.map((r) => ({ label: r.category_label ?? "Uncategorised", a: r.actual, b: r.amount, aLabel: "Actual", bLabel: "Budget" }))} />
        </ChartCard>
      </div>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">All companies</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Set a budget</h2>
        <p className="mb-3 text-xs text-slate-500">One budget per company / project / category / month. A company-level budget covers the whole company; a project budget covers only that project. There is no delete — a budget set by mistake is corrected to SAR 0 or to the right amount.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
              <option value="">Choose company…</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project (optional)</label>
            <select className={inputCls} value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">Company level (no project)</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">Choose category…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.type === "GA_CATEGORY" ? "G&A" : "Expense"})</option>)}
            </select>
          </div>
          <div><label className={labelCls}>Month</label><input type="month" className={inputCls} value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })} /></div>
          <div><label className={labelCls}>Budget amount (SAR)</label><input type="number" min="0" step="0.01" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submit}>Set budget</button>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No budgets set for {label}. Set one above.</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-3 gap-3">
            <Card className="p-4"><p className="text-xs text-slate-500">Total budget — {label}</p><p className="text-2xl font-bold text-slate-900">{sar(totals.budget)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Total actual — {label}</p><p className="text-2xl font-bold text-slate-900">{sar(totals.actual)}</p></Card>
            <Card className="p-4"><p className="text-xs text-slate-500">Variance (budget − actual)</p><p className={`text-2xl font-bold ${totals.variance >= 0 ? "text-teal-700" : "text-red-700"}`}>{totals.variance >= 0 ? "+" : "−"}{sar(Math.abs(totals.variance))}</p></Card>
          </div>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                  <th className="px-4 py-3">Category</th><th className="px-4 py-3">Company</th><th className="px-4 py-3">Project</th>
                  <th className="px-4 py-3 text-right">Budget</th><th className="px-4 py-3 text-right">Actual</th>
                  <th className="px-4 py-3 text-right">Variance</th><th className="px-4 py-3 text-right">Utilisation</th><th className="px-4 py-3">Status</th><th className="px-4 py-3"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100">
                    <td className="px-4 py-3">{r.category_label || r.category_id}<p className="text-xs text-slate-500">{r.category_type === "GA_CATEGORY" ? "G&A" : "Expense"}</p></td>
                    <td className="px-4 py-3">{r.company_name || "—"}</td>
                    <td className="px-4 py-3">{r.project_name ?? "Company level"}</td>
                    <td className="px-4 py-3 text-right font-medium">
                      {editing?.id === r.id ? (
                        <input type="number" min="0" step="0.01" className={inputCls} value={editing.amount} onChange={(e) => setEditing({ ...editing, amount: e.target.value })} />
                      ) : sar(r.amount)}
                    </td>
                    <td className="px-4 py-3 text-right">{sar(r.actual)}</td>
                    <td className={`px-4 py-3 text-right font-medium ${r.variance >= 0 ? "text-teal-700" : "text-red-700"}`}>{r.variance >= 0 ? "+" : "−"}{sar(Math.abs(r.variance))}</td>
                    <td className="px-4 py-3 text-right">{r.utilisation === null ? "—" : `${r.utilisation}%`}</td>
                    <td className="px-4 py-3">{r.overBudget ? <span className="font-medium text-red-700">Over budget</span> : <span className="text-teal-700">Within budget</span>}</td>
                    <td className="px-4 py-3">
                      {editing?.id === r.id ? (
                        <span className="flex gap-2">
                          <button className={btnPrimary} onClick={saveEdit}>Save</button>
                          <button className={btnSecondary} onClick={() => setEditing(null)}>Cancel</button>
                        </span>
                      ) : (
                        <button className={btnSecondary} onClick={() => setEditing({ id: r.id, amount: String(r.amount), month: r.month })}>Edit</button>
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="bg-slate-50 font-semibold">
                  <td className="px-4 py-3" colSpan={3}>Total — {label}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.budget)}</td>
                  <td className="px-4 py-3 text-right">{sar(totals.actual)}</td>
                  <td className={`px-4 py-3 text-right ${totals.variance >= 0 ? "text-teal-700" : "text-red-700"}`}>{totals.variance >= 0 ? "+" : "−"}{sar(Math.abs(totals.variance))}</td>
                  <td className="px-4 py-3 text-right">{totals.budget > 0 ? `${Math.round((totals.actual / totals.budget) * 100)}%` : "—"}</td>
                  <td className="px-4 py-3" colSpan={2}></td>
                </tr>
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  );
}
