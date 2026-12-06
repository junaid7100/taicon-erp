"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Variant { id: string; label: string; is_active: number }
interface Item { id: string; name: string; variants: Variant[] }
interface Store { id: string; name: string }
interface Receipt {
  id: string; store_name: string | null; item_name: string; variant_label: string | null;
  receipt_date: string; quantity: number; unit_cost: number; total_cost: number;
  expense_total: number | null; reference: string | null; remarks: string | null;
}
interface Option { id: string; label?: string }

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ReceiptsPage() {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [totals, setTotals] = useState({ receipts: 0, quantity: 0, totalCost: 0 });
  const [stores, setStores] = useState<Store[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [categories, setCategories] = useState<Option[]>([]);
  const [methods, setMethods] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({
    storeId: "", itemId: "", variantId: "", receiptDate: new Date().toISOString().slice(0, 10),
    quantity: "", unitCost: "", taxType: "NON_VAT", vatRate: "15",
    expenseCategoryId: "", paymentMethodId: "", reference: "", remarks: "",
  });

  const load = () => {
    setLoading(true);
    fetch("/api/inventory/receipts").then((r) => r.json()).then((d) => {
      setReceipts(d.receipts || []);
      setTotals(d.totals || { receipts: 0, quantity: 0, totalCost: 0 });
      setStores(d.stores || []);
      setItems(d.items || []);
      setCategories(d.expenseCategories || []);
      setMethods(d.paymentMethods || []);
      if (d.stores?.[0]) setForm((f) => ({ ...f, storeId: f.storeId || d.stores[0].id }));
      if (d.items?.[0]) setForm((f) => ({ ...f, itemId: f.itemId || d.items[0].id }));
      const safety = (d.expenseCategories || []).find((c: Option) => c.label === "Safety");
      if (safety) setForm((f) => ({ ...f, expenseCategoryId: f.expenseCategoryId || safety.id }));
      const bank = (d.paymentMethods || []).find((m: Option) => m.label === "Bank Transfer");
      if (bank) setForm((f) => ({ ...f, paymentMethodId: f.paymentMethodId || bank.id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const selectedItem = items.find((i) => i.id === form.itemId);
  const totalCost = (Number(form.quantity) || 0) * (Number(form.unitCost) || 0);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.storeId) { setError("Choose a store."); return; }
    if (!form.itemId) { setError("Choose an item."); return; }
    if (!(Number(form.quantity) > 0)) { setError("Enter a quantity more than 0."); return; }
    if (!(Number(form.unitCost) >= 0)) { setError("Enter a unit cost of 0 or more."); return; }
    if (!form.expenseCategoryId) { setError("Choose an expense category."); return; }
    if (!form.paymentMethodId) { setError("Choose a payment method."); return; }
    const res = await fetch("/api/inventory/receipts", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        storeId: form.storeId, itemId: form.itemId, variantId: form.variantId || undefined,
        receiptDate: form.receiptDate, quantity: Number(form.quantity), unitCost: Number(form.unitCost),
        taxType: form.taxType, vatRate: form.taxType === "VAT" ? Number(form.vatRate) : undefined,
        expenseCategoryId: form.expenseCategoryId, paymentMethodId: form.paymentMethodId,
        reference: form.reference, remarks: form.remarks,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Received ${form.quantity} × ${selectedItem?.name ?? "item"} — SAR ${totalCost.toLocaleString("en-US")} recorded as an expense and added to stock.`);
    setForm((f) => ({ ...f, variantId: "", quantity: "", unitCost: "", reference: "", remarks: "" }));
    load();
  };

  return (
    <div>
      <PageHeader title="Receipts" subtitle="Stock receipts into a store. A receipt is an expense immediately (spec §12) — the purchase cost is recorded as a Chunk 3 expense and the stock increases at the same time.">
      <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=receipts">CSV</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=receipts">Excel</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=receipts">PDF</a>
      </PageHeader>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading receipts…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Receipts</div><div className="text-2xl font-bold">{totals.receipts}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Units received</div><div className="text-2xl font-bold">{totals.quantity}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Purchase cost</div><div className="text-2xl font-bold">{sar(totals.totalCost)}</div></Card>
          </div>
          {error && <Card className="mb-4 border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</Card>}
          {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">{notice}</Card>}
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Record a receipt</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div><label className={labelCls}>Store</label>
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
                <input type="date" className={inputCls} value={form.receiptDate} onChange={(e) => setForm({ ...form, receiptDate: e.target.value })} /></div>
              <div><label className={labelCls}>Quantity</label>
                <input type="number" min="0" step="any" className={inputCls} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
              <div><label className={labelCls}>Unit cost (SAR)</label>
                <input type="number" min="0" step="any" className={inputCls} value={form.unitCost} onChange={(e) => setForm({ ...form, unitCost: e.target.value })} /></div>
              <div><label className={labelCls}>Tax type</label>
                <select className={inputCls} value={form.taxType} onChange={(e) => setForm({ ...form, taxType: e.target.value })}>
                  <option value="NON_VAT">Non-VAT</option><option value="VAT">VAT</option>
                </select></div>
              {form.taxType === "VAT" && (
                <div><label className={labelCls}>VAT rate %</label>
                  <input type="number" min="0" step="any" className={inputCls} value={form.vatRate} onChange={(e) => setForm({ ...form, vatRate: e.target.value })} /></div>
              )}
              <div><label className={labelCls}>Expense category</label>
                <select className={inputCls} value={form.expenseCategoryId} onChange={(e) => setForm({ ...form, expenseCategoryId: e.target.value })}>
                  <option value="">Choose…</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Payment method</label>
                <select className={inputCls} value={form.paymentMethodId} onChange={(e) => setForm({ ...form, paymentMethodId: e.target.value })}>
                  <option value="">Choose…</option>
                  {methods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Reference</label>
                <input className={inputCls} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="PO-2026-12-001" /></div>
              <div><label className={labelCls}>Remarks</label>
                <input className={inputCls} value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></div>
            </div>
            <div className="mt-3 text-sm text-slate-700">Total purchase cost: <strong>{sar(totalCost)}</strong>{form.taxType === "VAT" ? ` + VAT ${form.vatRate}%` : ""} — recorded as an expense and added to stock.</div>
            <button className={`${btnPrimary} mt-3`} onClick={submit}>Record receipt</button>
          </Card>
          <Card className="p-4">
            {receipts.length === 0 ? (
              <p className="text-sm text-slate-500">No receipts yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Store</th><th className="py-2 pr-2">Item</th>
                      <th className="py-2 pr-2">Variant</th><th className="py-2 pr-2 text-right">Qty</th>
                      <th className="py-2 pr-2 text-right">Unit cost</th><th className="py-2 pr-2 text-right">Total cost</th>
                      <th className="py-2 pr-2 text-right">Expense</th><th className="py-2 pr-2">Reference</th><th className="py-2">Remarks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {receipts.map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="py-2 pr-2">{formatDateShort(r.receipt_date)}</td>
                        <td className="py-2 pr-2">{r.store_name}</td>
                        <td className="py-2 pr-2 font-medium">{r.item_name}</td>
                        <td className="py-2 pr-2">{r.variant_label ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{r.quantity}</td>
                        <td className="py-2 pr-2 text-right">{sar(r.unit_cost)}</td>
                        <td className="py-2 pr-2 text-right font-semibold">{sar(r.total_cost)}</td>
                        <td className="py-2 pr-2 text-right">{sar(r.expense_total)}</td>
                        <td className="py-2 pr-2">{r.reference ?? "—"}</td>
                        <td className="py-2">{r.remarks ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">The Expense column is the linked Chunk 3 expense — the same purchase appears once in the expense register and once in stock.</p>
          </Card>
        </>
      )}
    </div>
  );
}
