"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Expense {
  id: string; company_id: string; company_name: string | null; project_id: string | null; project_name: string | null;
  category_label: string | null; expense_date: string; tax_type: string; base_amount: number; vat_rate: number | null;
  vat_amount: number; total_amount: number; payment_method_label: string | null; petty_cash_allocation_id: string | null;
  petty_cash_foreman: string | null; party: string | null; invoice_no: string | null; notes: string | null;
  receipt_file_id: string | null; receipt_file_name: string | null;
}
interface Option { id: string; label?: string; name?: string; company_id?: string }
interface Allocation { id: string; company_id: string; foreman_name: string; project_name: string | null; balance: { remaining: number } }

type Tab = "all" | "vat" | "non-vat" | "petty-cash" | "direct";
const TABS: { id: Tab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "vat", label: "VAT" },
  { id: "non-vat", label: "Non-VAT" },
  { id: "petty-cash", label: "Petty cash" },
  { id: "direct", label: "Direct payments" },
];

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ExpensesPage() {
  const [tab, setTab] = useState<Tab>("all");
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [totals, setTotals] = useState({ count: 0, base: 0, vat: 0, total: 0 });
  const [categories, setCategories] = useState<Option[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<Option[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    companyId: "", projectId: "", categoryId: "", date: new Date().toISOString().slice(0, 10),
    taxType: "NON_VAT" as "VAT" | "NON_VAT", baseAmount: "", vatRate: "15", paymentMethodId: "",
    pettyCashAllocationId: "", party: "", invoiceNo: "", notes: "",
  });
  const [receiptFile, setReceiptFile] = useState<File | null>(null);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ tab });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    if (categoryId) q.set("categoryId", categoryId);
    if (search) q.set("search", search);
    fetch(`/api/finance/expenses?${q}`).then((r) => r.json()).then((d) => {
      setExpenses(d.expenses || []);
      setTotals(d.totals || { count: 0, base: 0, vat: 0, total: 0 });
      if (d.lists) { setCategories(d.lists.categories || []); setPaymentMethods(d.lists.paymentMethods || []); }
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [tab, companyId, projectId, categoryId, search]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) { setCompanyId(d.companies[0].id); setForm((f) => ({ ...f, companyId: d.companies[0].id })); }
    }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
    fetch("/api/finance/petty-cash").then((r) => r.json()).then((d) => setAllocations(d.allocations || [])).catch(() => {});
  }, []);

  const paymentMethodLabel = paymentMethods.find((m) => m.id === form.paymentMethodId)?.label;
  const isPettyCash = paymentMethodLabel === "Petty Cash";
  const companyProjects = projects.filter((p) => !form.companyId || p.company_id === form.companyId);
  const companyAllocations = allocations.filter((a) => !form.companyId || a.company_id === form.companyId);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.categoryId) { setError("Choose a category."); return; }
    if (!form.baseAmount || Number(form.baseAmount) < 0) { setError("Enter a base amount of 0 or more."); return; }
    if (!form.paymentMethodId) { setError("Choose a payment method."); return; }
    if (isPettyCash && !form.pettyCashAllocationId) { setError("A Petty Cash expense needs a petty-cash allocation."); return; }
    const res = await fetch("/api/finance/expenses", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: form.companyId, projectId: form.projectId || undefined, categoryId: form.categoryId,
        expenseDate: form.date, taxType: form.taxType, baseAmount: Number(form.baseAmount),
        vatRate: form.taxType === "VAT" ? Number(form.vatRate) : undefined,
        paymentMethodId: form.paymentMethodId,
        pettyCashAllocationId: isPettyCash ? form.pettyCashAllocationId : undefined,
        party: form.party, invoiceNo: form.invoiceNo, notes: form.notes,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    const expenseId = d.expense?.id as string | undefined;
    if (receiptFile && expenseId) {
      const fd = new FormData();
      fd.append("file", receiptFile);
      fd.append("ownerType", "Expense");
      fd.append("ownerId", expenseId);
      const up = await fetch("/api/files", { method: "POST", body: fd });
      const ud = await up.json().catch(() => ({}));
      if (up.ok && ud.file?.id) {
        await fetch(`/api/finance/expenses/${expenseId}`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ receiptFileId: ud.file.id }),
        });
      }
    }
    setNotice(`Expense recorded — total ${sar(d.expense?.total_amount ?? 0)}${isPettyCash ? " (petty cash — allocation balance reduced)" : ""}.`);
    setForm({ ...form, categoryId: "", baseAmount: "", party: "", invoiceNo: "", notes: "", pettyCashAllocationId: "" });
    setReceiptFile(null);
    load();
  };

  const exportHref = (format: string) => {
    const q = new URLSearchParams({ format, kind: "project", tab });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    if (categoryId) q.set("categoryId", categoryId);
    return `/api/exports/expenses?${q}`;
  };

  return (
    <div>
      <PageHeader title="Expenses" subtitle="One expense form for project expenses and direct payments — Payment Method is what distinguishes them (spec §7.2–7.3). VAT shows VAT amount/rate fields, Non-VAT hides them.">
        <Link className={btnSecondary} href="/finance/expenses/monthly">Monthly view</Link>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? btnPrimary : btnSecondary} onClick={() => setTab(t.id)}>
            {t.label}{tab === t.id ? ` (${totals.count})` : ""}
          </button>
        ))}
        <span className="ml-auto flex gap-2">
          <a className={btnSecondary} href={exportHref("csv")}>Export CSV</a>
          <a className={btnSecondary} href={exportHref("xlsx")}>Export Excel</a>
          <a className={btnSecondary} href={exportHref("pdf")}>Export PDF</a>
        </span>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Expenses</p><p className="text-2xl font-bold text-slate-900">{totals.count}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Net of VAT</p><p className="text-2xl font-bold text-slate-900">{sar(totals.base)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">VAT</p><p className="text-2xl font-bold text-slate-900">{sar(totals.vat)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Total</p><p className="text-2xl font-bold text-slate-900">{sar(totals.total)}</p></Card>
      </div>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Record expense</h2>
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
            <label className={labelCls}>Date</label>
            <input type="date" className={inputCls} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
              <option value="">Choose category…</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Tax type</label>
            <div className="flex gap-2">
              <button type="button" className={form.taxType === "NON_VAT" ? btnPrimary : btnSecondary} onClick={() => setForm({ ...form, taxType: "NON_VAT" })}>Non-VAT</button>
              <button type="button" className={form.taxType === "VAT" ? btnPrimary : btnSecondary} onClick={() => setForm({ ...form, taxType: "VAT" })}>VAT</button>
            </div>
          </div>
          <div>
            <label className={labelCls}>Base amount (SAR)</label>
            <input type="number" min="0" step="0.01" className={inputCls} value={form.baseAmount} onChange={(e) => setForm({ ...form, baseAmount: e.target.value })} />
          </div>
          {form.taxType === "VAT" && (
            <div>
              <label className={labelCls}>VAT rate (%)</label>
              <input type="number" min="0" step="0.01" className={inputCls} value={form.vatRate} onChange={(e) => setForm({ ...form, vatRate: e.target.value })} />
              <p className="mt-1 text-xs text-slate-500">VAT = base × rate ÷ 100. Total = base + VAT.</p>
            </div>
          )}
          <div>
            <label className={labelCls}>Payment method</label>
            <select className={inputCls} value={form.paymentMethodId} onChange={(e) => setForm({ ...form, paymentMethodId: e.target.value, pettyCashAllocationId: "" })}>
              <option value="">Choose payment method…</option>
              {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          {isPettyCash && (
            <div>
              <label className={labelCls}>Petty-cash allocation</label>
              <select className={inputCls} value={form.pettyCashAllocationId} onChange={(e) => setForm({ ...form, pettyCashAllocationId: e.target.value })}>
                <option value="">Choose allocation…</option>
                {companyAllocations.map((a) => <option key={a.id} value={a.id}>{a.foreman_name} — {a.project_name || "Company level"} ({sar(a.balance.remaining)} left)</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-500">The expense reduces this allocation&apos;s balance. An expense above the remaining balance is blocked.</p>
            </div>
          )}
          <div>
            <label className={labelCls}>Party</label>
            <input className={inputCls} value={form.party} onChange={(e) => setForm({ ...form, party: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Invoice no.</label>
            <input className={inputCls} value={form.invoiceNo} onChange={(e) => setForm({ ...form, invoiceNo: e.target.value })} />
          </div>
          <div>
            <label className={labelCls}>Receipt file</label>
            <input type="file" className={inputCls} onChange={(e) => setReceiptFile(e.target.files?.[0] || null)} />
          </div>
          <div className="md:col-span-2">
            <label className={labelCls}>Notes</label>
            <input className={inputCls} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submit}>Record expense</button>
      </Card>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-4">
          <div>
            <label className={labelCls}>Search invoice, party…</label>
            <input className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search invoice, party…" />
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
              {projects.filter((p) => !companyId || p.company_id === companyId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <select className={inputCls} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">All categories</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : expenses.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No expenses match this view.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Date</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Project</th>
                <th className="px-4 py-3">Party</th><th className="px-4 py-3">Payment</th><th className="px-4 py-3">Base</th>
                <th className="px-4 py-3">VAT</th><th className="px-4 py-3">Total</th><th className="px-4 py-3">Receipt</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((e) => (
                <tr key={e.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">{formatDateShort(e.expense_date)}</td>
                  <td className="px-4 py-3">{e.category_label}{e.invoice_no && <p className="text-xs text-slate-500">{e.invoice_no}</p>}</td>
                  <td className="px-4 py-3">{e.project_name || "Company level"}</td>
                  <td className="px-4 py-3">{e.party || "—"}</td>
                  <td className="px-4 py-3">{e.payment_method_label}{e.petty_cash_allocation_id && <p className="text-xs text-slate-500">{e.petty_cash_foreman}</p>}</td>
                  <td className="px-4 py-3">{sar(e.base_amount)}</td>
                  <td className="px-4 py-3">{e.tax_type === "VAT" ? sar(e.vat_amount) : "—"}</td>
                  <td className="px-4 py-3 font-medium">{sar(e.total_amount)}</td>
                  <td className="px-4 py-3">{e.receipt_file_name ? e.receipt_file_name : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
