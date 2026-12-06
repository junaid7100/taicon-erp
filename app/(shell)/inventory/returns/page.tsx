"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Variant { id: string; label: string; is_active: number }
interface Item { id: string; name: string; variants: Variant[] }
interface Store { id: string; name: string }
interface Employee { id: string; employee_code: string; full_name: string }
interface ReturnRow {
  id: string; employee_name: string | null; employee_code: string | null; store_name: string | null;
  item_name: string; variant_label: string | null; return_date: string; quantity: number;
  condition: string; remarks: string | null;
}

export default function ReturnsPage() {
  const [returns, setReturns] = useState<ReturnRow[]>([]);
  const [totals, setTotals] = useState({ returns: 0, good: 0, damaged: 0, quantity: 0 });
  const [stores, setStores] = useState<Store[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    employeeId: "", storeId: "", itemId: "", variantId: "",
    returnDate: new Date().toISOString().slice(0, 10), quantity: "", condition: "GOOD", remarks: "",
  });

  const load = () => {
    setLoading(true);
    fetch("/api/inventory/returns").then((r) => r.json()).then((d) => {
      setReturns(d.returns || []);
      setTotals(d.totals || { returns: 0, good: 0, damaged: 0, quantity: 0 });
      setStores(d.stores || []);
      setItems(d.items || []);
      setEmployees(d.employees || []);
      if (d.stores?.[0]) setForm((f) => ({ ...f, storeId: f.storeId || d.stores[0].id }));
      if (d.items?.[0]) setForm((f) => ({ ...f, itemId: f.itemId || d.items[0].id }));
      if (d.employees?.[0]) setForm((f) => ({ ...f, employeeId: f.employeeId || d.employees[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const selectedItem = items.find((i) => i.id === form.itemId);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.employeeId) { setError("Choose an employee."); return; }
    if (!form.storeId) { setError("Choose a store."); return; }
    if (!form.itemId) { setError("Choose an item."); return; }
    if (!(Number(form.quantity) > 0)) { setError("Enter a quantity more than 0."); return; }
    const res = await fetch("/api/inventory/returns", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        employeeId: form.employeeId, storeId: form.storeId, itemId: form.itemId,
        variantId: form.variantId || undefined, returnDate: form.returnDate,
        quantity: Number(form.quantity), condition: form.condition, remarks: form.remarks,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Returned ${form.quantity} × ${selectedItem?.name ?? "item"} (${form.condition === "GOOD" ? "Good — restocked" : "Damaged — not restocked"}).`);
    setForm((f) => ({ ...f, variantId: "", quantity: "", remarks: "" }));
    load();
  };

  return (
    <div>
      <PageHeader title="Returns" subtitle="Returns: Good restocks, Damaged stays visible but is not available for re-issue. Both reduce the employee's holdings.">
      <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=returns">CSV</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=returns">Excel</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=returns">PDF</a>
      </PageHeader>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading returns…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Returns</div><div className="text-2xl font-bold">{totals.returns}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Good</div><div className="text-2xl font-bold">{totals.good}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Damaged</div><div className="text-2xl font-bold">{totals.damaged}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Units returned</div><div className="text-2xl font-bold">{totals.quantity}</div></Card>
          </div>
          {error && <Card className="mb-4 border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</Card>}
          {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">{notice}</Card>}
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Record a return</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div><label className={labelCls}>Employee</label>
                <select className={inputCls} value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
                  {employees.map((e) => <option key={e.id} value={e.id}>{e.employee_code} — {e.full_name}</option>)}
                </select></div>
              <div><label className={labelCls}>Store (returned to)</label>
                <select className={inputCls} value={form.storeId} onChange={(e) => setForm({ ...form, storeId: e.target.value })}>
                  {stores.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Item</label>
                <select className={inputCls} value={form.itemId} onChange={(e) => setForm({ ...form, itemId: e.target.value, variantId: "" })}>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Variant (optional)</label>
                <select className={inputCls} value={form.variantId} onChange={(e) => setForm({ ...form, variantId: e.target.value })}>
                  <option value="">No variant</option>
                  {(selectedItem?.variants || []).filter((v) => v.is_active).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Date</label>
                <input type="date" className={inputCls} value={form.returnDate} onChange={(e) => setForm({ ...form, returnDate: e.target.value })} /></div>
              <div><label className={labelCls}>Quantity</label>
                <input type="number" min="0" step="any" className={inputCls} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
              <div><label className={labelCls}>Condition</label>
                <select className={inputCls} value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>
                  <option value="GOOD">Good — restocks</option><option value="DAMAGED">Damaged — stays visible, not re-issuable</option>
                </select></div>
              <div className="md:col-span-2"><label className={labelCls}>Remarks</label>
                <input className={inputCls} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <button className={`${btnPrimary} mt-4`} onClick={submit}>Record return</button>
            <p className="mt-2 text-xs text-slate-500">A return is blocked when it exceeds what the employee currently holds of that item/variant.</p>
          </Card>
          <Card className="p-4">
            {returns.length === 0 ? (
              <p className="text-sm text-slate-500">No returns yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Employee</th><th className="py-2 pr-2">Store</th>
                      <th className="py-2 pr-2">Item</th><th className="py-2 pr-2">Variant</th>
                      <th className="py-2 pr-2 text-right">Qty</th><th className="py-2 pr-2">Condition</th><th className="py-2">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {returns.map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="py-2 pr-2">{formatDateShort(r.return_date)}</td>
                        <td className="py-2 pr-2">{r.employee_name} <span className="text-xs text-slate-500">({r.employee_code})</span></td>
                        <td className="py-2 pr-2">{r.store_name}</td>
                        <td className="py-2 pr-2 font-medium">{r.item_name}</td>
                        <td className="py-2 pr-2">{r.variant_label ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{r.quantity}</td>
                        <td className="py-2 pr-2">
                          {r.condition === "GOOD"
                            ? <span className="rounded bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">Good</span>
                            : <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">Damaged</span>}
                        </td>
                        <td className="py-2">{r.remarks ?? "—"}</td>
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
