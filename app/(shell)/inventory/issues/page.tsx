"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Variant { id: string; label: string; is_active: number }
interface Item { id: string; name: string; reissue_interval_days: number | null; variants: Variant[] }
interface Store { id: string; name: string }
interface Employee { id: string; employee_code: string; full_name: string }
interface Issue {
  id: string; employee_name: string | null; employee_code: string | null; store_name: string | null;
  item_name: string; variant_label: string | null; issue_date: string; quantity: number;
  remarks: string | null; early_issue: number; approved_by_name: string | null;
  deduction_amount: number | null;
}
interface Option { id: string; label?: string }

export default function IssuesPage() {
  const [issues, setIssues] = useState<Issue[]>([]);
  const [totals, setTotals] = useState({ issues: 0, quantity: 0, early: 0 });
  const [stores, setStores] = useState<Store[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [deductionTypes, setDeductionTypes] = useState<Option[]>([]);
  const [defaultDeductionTypeId, setDefaultDeductionTypeId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [earlyPrompt, setEarlyPrompt] = useState<{ message: string; lastIssueDate: string | null; intervalDays: number | null; earliestNextDate: string | null } | null>(null);
  const [form, setForm] = useState({
    employeeId: "", storeId: "", itemId: "", variantId: "",
    issueDate: new Date().toISOString().slice(0, 10), quantity: "", remarks: "",
  });
  const [approval, setApproval] = useState({ approved: false, approvalNote: "", deductionAmount: "" });

  const load = () => {
    setLoading(true);
    fetch("/api/inventory/issues").then((r) => r.json()).then((d) => {
      setIssues(d.issues || []);
      setTotals(d.totals || { issues: 0, quantity: 0, early: 0 });
      setStores(d.stores || []);
      setItems(d.items || []);
      setEmployees(d.employees || []);
      setDeductionTypes(d.deductionTypes || []);
      setDefaultDeductionTypeId(d.defaultEarlyIssueDeductionTypeId || null);
      if (d.stores?.[0]) setForm((f) => ({ ...f, storeId: f.storeId || d.stores[0].id }));
      if (d.items?.[0]) setForm((f) => ({ ...f, itemId: f.itemId || d.items[0].id }));
      if (d.employees?.[0]) setForm((f) => ({ ...f, employeeId: f.employeeId || d.employees[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const selectedItem = items.find((i) => i.id === form.itemId);

  const submit = async (approved: boolean) => {
    setError(""); setNotice(""); setEarlyPrompt(null);
    if (!form.employeeId) { setError("Choose an employee."); return; }
    if (!form.storeId) { setError("Choose a store."); return; }
    if (!form.itemId) { setError("Choose an item."); return; }
    if (!(Number(form.quantity) > 0)) { setError("Enter a quantity more than 0."); return; }
    const res = await fetch("/api/inventory/issues", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: form.employeeId, storeId: form.storeId, itemId: form.itemId,
        variantId: form.variantId || undefined, issueDate: form.issueDate,
        quantity: Number(form.quantity), remarks: form.remarks,
        approved, approvalNote: approval.approvalNote,
        deductionAmount: approval.deductionAmount === "" ? undefined : Number(approval.deductionAmount),
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (d.earlyIssue) {
        setEarlyPrompt({
          message: d.error || "Early issue.",
          lastIssueDate: d.earlyIssue.lastIssueDate,
          intervalDays: d.earlyIssue.intervalDays,
          earliestNextDate: d.earlyIssue.earliestNextDate,
        });
        return;
      }
      setError(d.error || "Could not save.");
      return;
    }
    setNotice(`Issued ${form.quantity} × ${selectedItem?.name ?? "item"}${d.issue?.early_issue ? " — early issue, approved" : ""}${d.issue?.deduction_id ? ` — payroll deduction SAR ${d.issue.deduction_amount}` : ""}.`);
    setForm((f) => ({ ...f, variantId: "", quantity: "", remarks: "" }));
    setApproval({ approved: false, approvalNote: "", deductionAmount: "" });
    load();
  };

  return (
    <div>
      <PageHeader title="Issues" subtitle="Issue items to employees. Issuing before the item's re-issue interval triggers an early-issue prompt — the issue can still proceed with approval, and an early issue can be linked to a payroll deduction.">
        <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=issues">CSV</a>
        <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=issues">Excel</a>
        <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=issues">PDF</a>
      </PageHeader>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading issues…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Issues</div><div className="text-2xl font-bold">{totals.issues}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Units issued</div><div className="text-2xl font-bold">{totals.quantity}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Early issues</div><div className="text-2xl font-bold">{totals.early}</div></Card>
          </div>
          {error && <Card className="mb-4 border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</Card>}
          {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">{notice}</Card>}
          {earlyPrompt && (
            <Card className="mb-5 border-amber-200 bg-amber-50 p-4">
              <div className="text-sm font-semibold text-amber-900">Early issue — approval needed</div>
              <p className="mt-1 text-sm text-amber-800">{earlyPrompt.message}</p>
              <p className="mt-1 text-sm text-amber-800">
                Last issued {earlyPrompt.lastIssueDate ? formatDateShort(earlyPrompt.lastIssueDate) : "—"}; interval {earlyPrompt.intervalDays} days; next issue due {earlyPrompt.earliestNextDate ? formatDateShort(earlyPrompt.earliestNextDate) : "—"}.
              </p>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div><label className={labelCls}>Approval note (optional)</label>
                  <input className={inputCls} value={approval.approvalNote} onChange={(e) => setApproval({ ...approval, approvalNote: e.target.value })} placeholder="Reason for issuing early" /></div>
                <div><label className={labelCls}>Payroll deduction (SAR, optional — charged to this employee)</label>
                  <input type="number" min="0" step="any" className={inputCls} value={approval.deductionAmount} onChange={(e) => setApproval({ ...approval, deductionAmount: e.target.value })} placeholder="e.g. 150" /></div>
              </div>
              <p className="mt-2 text-xs text-amber-700">
                The deduction uses the &quot;Early Uniform / PPE Issue&quot; type by default and applies to this month&apos;s payroll run, like any Finance-recorded deduction.
              </p>
              <div className="mt-3 flex gap-2">
                <button className={btnPrimary} onClick={async () => await submit(true)}>Approve &amp; issue anyway</button>
                <button className={btnSecondary} onClick={() => setEarlyPrompt(null)}>Cancel</button>
              </div>
            </Card>
          )}
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Issue an item</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div><label className={labelCls}>Employee</label>
                <select className={inputCls} value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.employee_code} — {e.full_name}</option>)}
                </select></div>
              <div><label className={labelCls}>Store</label>
                <select className={inputCls} value={form.storeId} onChange={(e) => setForm({ ...form, storeId: e.target.value })}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Item</label>
                <select className={inputCls} value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value, variantId: "" })}>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}{i.reissue_interval_days ? ` — re-issue every ${i.reissue_interval_days} days` : ""}</option>)}
                </select></div>
              <div><label className={labelCls}>Variant (optional)</label>
                <select className={inputCls} value={form.variantId} onChange={(e) => setForm({ ...form, variantId: e.target.value })}>
                  <option value="">No variant</option>
                  {(selectedItem?.variants || []).filter((v) => v.is_active).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Date</label>
                <input type="date" className={inputCls} value={form.issueDate} onChange={(e) => setForm({ ...form, issueDate: e.target.value })} /></div>
              <div><label className={labelCls}>Quantity</label>
                <input type="number" min="0" step="any" className={inputCls} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
              <div className="md:col-span-3"><label className={labelCls}>Remarks</label>
                <input className={inputCls} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button className={`${btnPrimary} mt-4`} onClick={async () => await submit(false)}>Issue</button>
            <p className="mt-2 text-xs text-slate-500">An issue is blocked when it exceeds the available stock of that item/variant at the chosen store.</p>
          </Card>
          <Card className="p-4">
            {issues.length === 0 ? (
              <p className="text-sm text-slate-500">No issues yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Employee</th><th className="py-2 pr-2">Store</th>
                      <th className="py-2 pr-2">Item</th><th className="py-2 pr-2">Variant</th>
                      <th className="py-2 pr-2 text-right">Qty</th><th className="py-2 pr-2">Early?</th>
                      <th className="py-2 pr-2">Approved by</th><th className="py-2 pr-2 text-right">Deduction</th><th className="py-2">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {issues.map((i) => (
                      <tr key={i.id} className="border-b last:border-0">
                        <td className="py-2 pr-2">{formatDateShort(i.issue_date)}</td>
                        <td className="py-2 pr-2">{i.employee_name} <span className="text-xs text-slate-500">({i.employee_code})</span></td>
                        <td className="py-2 pr-2">{i.store_name}</td>
                        <td className="py-2 pr-2 font-medium">{i.item_name}</td>
                        <td className="py-2 pr-2">{i.variant_label ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{i.quantity}</td>
                        <td className="py-2 pr-2">{i.early_issue ? <span className="rounded bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">Early</span> : "—"}</td>
                        <td className="py-2 pr-2">{i.approved_by_name ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{i.deduction_amount ? `SAR ${Number(i.deduction_amount).toLocaleString("en-US")}` : "—"}</td>
                        <td className="py-2">{i.remarks ?? "—"}</td>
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
