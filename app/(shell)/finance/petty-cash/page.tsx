"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Balance { allocated: number; expensesTotal: number; advancesTotal: number; spent: number; remaining: number }
interface Allocation {
  id: string; company_id: string; company_name: string | null; project_id: string | null; project_name: string | null;
  foreman_name: string; allocation_date: string; amount: number; reference: string | null; notes: string | null;
  balance: Balance;
}
interface Expense {
  id: string; expense_date: string; category_label: string | null; base_amount: number; vat_amount: number;
  total_amount: number; party: string | null; invoice_no: string | null; tax_type: string;
}
interface Advance {
  id: string; advance_date: string; amount: number; employee_name: string | null; employee_code: string | null;
  reason: string | null; reference: string | null; status: string;
}
interface Option { id: string; name?: string; company_id?: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PettyCashPage() {
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [totals, setTotals] = useState({ allocations: 0, allocated: 0, spent: 0, remaining: 0 });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ allocation: Allocation; expenses: Expense[]; advances: Advance[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [form, setForm] = useState({ companyId: "", projectId: "", foremanName: "", date: new Date().toISOString().slice(0, 10), amount: "", reference: "", notes: "" });
  const [attachFile, setAttachFile] = useState<File | null>(null);

  const load = () => {
    setLoading(true);
    const q = companyId ? `?companyId=${companyId}` : "";
    fetch(`/api/finance/petty-cash${q}`).then((r) => r.json()).then((d) => {
      setAllocations(d.allocations || []);
      setTotals(d.totals || { allocations: 0, allocated: 0, spent: 0, remaining: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [companyId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) { setCompanyId(d.companies[0].id); setForm((f) => ({ ...f, companyId: d.companies[0].id })); }
    }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    fetch(`/api/finance/petty-cash/${id}`).then((r) => r.json()).then((d) => setDetail(d.allocation ? d : null)).catch(() => {}).finally(() => setDetailLoading(false));
  };

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.foremanName.trim()) { setError("Enter the recipient (foreman name) — foremen have no login."); return; }
    if (!form.amount || Number(form.amount) <= 0) { setError("Enter an amount more than 0."); return; }
    const res = await fetch("/api/finance/petty-cash", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: form.companyId, projectId: form.projectId || undefined, foremanName: form.foremanName,
        date: form.date, amount: Number(form.amount), reference: form.reference, notes: form.notes,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    const allocId = d.allocation?.id as string | undefined;
    if (attachFile && allocId) {
      const fd = new FormData();
      fd.append("file", attachFile);
      fd.append("ownerType", "PettyCashAllocation");
      fd.append("ownerId", allocId);
      const up = await fetch("/api/files", { method: "POST", body: fd });
      const ud = await up.json().catch(() => ({}));
      if (up.ok && ud.file?.id) {
        await fetch(`/api/finance/petty-cash/${allocId}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ attachmentFileId: ud.file.id }),
        });
      }
    }
    setNotice(`Allocated ${sar(Number(form.amount))} to ${form.foremanName}.`);
    setForm({ ...form, foremanName: "", amount: "", reference: "", notes: "" });
    setAttachFile(null);
    load();
  };

  const companyProjects = projects.filter((p) => !form.companyId || p.company_id === form.companyId);

  return (
    <div>
      <PageHeader title="Petty cash" subtitle="Allocations to foremen and projects, with balance (spec §7.1). Site expenses and worker advances reduce the balance: Allocated − Expenses − Advances = Remaining.">
        <Link className={btnSecondary} href="/finance/petty-cash/monthly">Monthly view</Link>
        <a className={btnSecondary} href="/api/exports/finance?format=csv&kind=petty-cash">CSV</a>
        <a className={btnSecondary} href="/api/exports/finance?format=xlsx&kind=petty-cash">Excel</a>
        <a className={btnSecondary} href="/api/exports/finance?format=pdf&kind=petty-cash">PDF</a>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Allocations</p><p className="text-2xl font-bold text-slate-900">{totals.allocations}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Allocated</p><p className="text-2xl font-bold text-slate-900">{sar(totals.allocated)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Spent</p><p className="text-2xl font-bold text-slate-900">{sar(totals.spent)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Balance held</p><p className="text-2xl font-bold text-slate-900">{sar(totals.remaining)}</p></Card>
      </div>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Allocate petty cash</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value, projectId: "" })}>
              <option value="">Choose company…</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={form.projectId} onChange={(e) => setForm({ ...form, projectId: e.target.value })}>
              <option value="">Company level (no project)</option>
              {companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Recipient (foreman name)</label>
            <input className={inputCls} value={form.foremanName} onChange={(e) => setForm({ ...form, foremanName: e.target.value })} placeholder="Foreman name — no login" />
          </div>
          <div>
            <label className={labelCls}>Date</label>
            <input type="date" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Amount (SAR)</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Reference</label>
            <input className={inputCls} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="e.g. PC-2026-12-002" />
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Notes</label>
            <input className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Attachment</label>
            <input type="file" className={inputCls} onChange={(e) => setAttachFile(e.target.files?.[0] || null)} />
          </div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submit}>Allocate petty cash</button>
        <p className="mt-2 text-xs text-slate-500">Foremen have no ERP login — the recipient is a name, and Finance records what the site spends against it.</p>
      </Card>

      <Card className="mb-5 p-4">
        <label className={labelCls}>Company</label>
        <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
          <option value="">All companies</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : allocations.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No allocations yet.</Card>
      ) : (
        <Card className="mb-5 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Recipient (foreman — no login)</th><th className="px-4 py-3">Project</th><th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Allocated</th><th className="px-4 py-3">Spent</th><th className="px-4 py-3">Balance</th><th className="px-4 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {allocations.map((a) => (
                <tr key={a.id} className="border-b border-slate-100">
                  <td className="px-4 py-3 font-medium">{a.foreman_name}{a.reference && <p className="text-xs font-normal text-slate-500">{a.reference}</p>}</td>
                  <td className="px-4 py-3">{a.project_name || "Company level"}</td>
                  <td className="px-4 py-3">{formatDateShort(a.allocation_date)}</td>
                  <td className="px-4 py-3">{sar(a.balance.allocated)}</td>
                  <td className="px-4 py-3">{sar(a.balance.spent)}</td>
                  <td className="px-4 py-3 font-medium">{sar(a.balance.remaining)}</td>
                  <td className="px-4 py-3"><button className={btnSecondary} onClick={() => openDetail(a.id)}>Drill down</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {selectedId && (
        <Card className="p-4">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Allocation detail</h2>
          {detailLoading ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : detail ? (
            <div>
              <p className="mb-3 text-sm text-slate-700">
                {detail.allocation.foreman_name} · {detail.allocation.project_name || "Company level"} · {formatDateShort(detail.allocation.allocation_date)} —{" "}
                {sar(detail.allocation.balance.allocated)} allocated − {sar(detail.allocation.balance.expensesTotal)} expenses − {sar(detail.allocation.balance.advancesTotal)} advances ={" "}
                <strong>{sar(detail.allocation.balance.remaining)} remaining</strong>
              </p>
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Expenses from this allocation ({detail.expenses.length})</h3>
              {detail.expenses.length === 0 ? (
                <p className="mb-3 text-sm text-slate-500">No expenses yet.</p>
              ) : (
                <table className="mb-4 w-full text-left text-sm">
                  <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-2">Date</th><th className="px-2 py-2">Category</th><th className="px-2 py-2">Party</th><th className="px-2 py-2">Invoice</th><th className="px-2 py-2">Total</th>
                  </tr></thead>
                  <tbody>
                    {detail.expenses.map((e) => (
                      <tr key={e.id} className="border-b border-slate-100">
                        <td className="px-2 py-2">{formatDateShort(e.expense_date)}</td>
                        <td className="px-2 py-2">{e.category_label}</td>
                        <td className="px-2 py-2">{e.party || "—"}</td>
                        <td className="px-2 py-2">{e.invoice_no || "—"}</td>
                        <td className="px-2 py-2 font-medium">{sar(e.total_amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Worker advances from this allocation ({detail.advances.length})</h3>
              {detail.advances.length === 0 ? (
                <p className="text-sm text-slate-500">No advances yet.</p>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-2">Date</th><th className="px-2 py-2">Employee</th><th className="px-2 py-2">Amount</th><th className="px-2 py-2">Status</th>
                  </tr></thead>
                  <tbody>
                    {detail.advances.map((a) => (
                      <tr key={a.id} className="border-b border-slate-100">
                        <td className="px-2 py-2">{formatDateShort(a.advance_date)}</td>
                        <td className="px-2 py-2">{a.employee_name} <span className="text-xs text-slate-500">({a.employee_code})</span></td>
                        <td className="px-2 py-2 font-medium">{sar(a.amount)}</td>
                        <td className="px-2 py-2">{a.status === "RECOVERED" ? "Recovered" : "Open"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <p className="text-sm text-slate-500">Could not load this allocation.</p>
          )}
        </Card>
      )}
    </div>
  );
}
