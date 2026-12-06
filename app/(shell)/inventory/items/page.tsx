"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, HBarChart } from "@/components/charts";

interface Variant { id: string; label: string; is_active: number }
interface Item {
  id: string; name: string; category_label: string | null; unit_label: string | null;
  description: string | null; min_stock: number; reissue_interval_days: number | null;
  is_active: number; variants: Variant[];
}
interface StockRow {
  item_id: string; item_name: string; variant_id: string | null; variant_label: string | null;
  balance: number; min_stock: number;
}
interface Option { id: string; label?: string; name?: string }

export default function ItemsPage() {
  const [items, setItems] = useState<Item[]>([]);
  const [stock, setStock] = useState<StockRow[]>([]);
  const [totals, setTotals] = useState({ items: 0, active: 0 });
  const [categories, setCategories] = useState<Option[]>([]);
  const [units, setUnits] = useState<Option[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ companyId: "", name: "", categoryId: "", unitId: "", description: "", minStock: "0", reissueIntervalDays: "", variants: "" });
  const [variantForm, setVariantForm] = useState({ itemId: "", label: "" });

  const load = () => {
    setLoading(true);
    fetch("/api/inventory/items?includeInactive=1").then((r) => r.json()).then((d) => {
      setItems(d.items || []);
      setTotals(d.totals || { items: 0, active: 0 });
      setCategories(d.categories || []);
      setUnits(d.units || []);
    }).catch(() => {}).finally(() => setLoading(false));
    fetch("/api/inventory").then((r) => r.json()).then((d) => setStock(d.stock || [])).catch(() => {});
  };
  useEffect(() => {
    load();
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {});
  }, []);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.name.trim()) { setError("Enter an item name."); return; }
    if (!form.categoryId) { setError("Choose a category."); return; }
    if (!form.unitId) { setError("Choose a unit."); return; }
    const res = await fetch("/api/inventory/items", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: form.companyId, name: form.name, categoryId: form.categoryId, unitId: form.unitId,
        description: form.description, minStock: Number(form.minStock) || 0,
        reissueIntervalDays: form.reissueIntervalDays === "" ? undefined : Number(form.reissueIntervalDays),
        variants: form.variants.split(",").map((v) => v.trim()).filter(Boolean),
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Item ${form.name} added.`);
    setForm((f) => ({ ...f, name: "", description: "", minStock: "0", reissueIntervalDays: "", variants: "" }));
    load();
  };

  const addVariant = async () => {
    setError(""); setNotice("");
    if (!variantForm.itemId) { setError("Choose an item for the variant."); return; }
    if (!variantForm.label.trim()) { setError("Enter a variant label (e.g. Size 43, Red)."); return; }
    const res = await fetch(`/api/inventory/items/${variantForm.itemId}/variants`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: variantForm.label }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Variant "${variantForm.label}" added.`);
    setVariantForm({ itemId: "", label: "" });
    load();
  };

  const toggleActive = async (item: Item) => {
    await fetch(`/api/inventory/items/${item.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive: !item.is_active }),
    });
    load();
  };

  return (
    <div>
      <PageHeader title="Items" subtitle="Item master: category, unit, description, min. stock, re-issue interval, variants (sizes or colours, one at a time).">
      <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=items">CSV</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=items">Excel</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=items">PDF</a>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Stock on hand vs minimum" subtitle="Top items by on-hand balance" empty={stock.length === 0}>
          <HBarChart
            data={[...stock]
              .sort((a, b) => b.balance - a.balance)
              .slice(0, 10)
              .map((r) => ({
                label: r.variant_label ? `${r.item_name} (${r.variant_label})` : r.item_name,
                a: r.balance,
                b: r.min_stock,
                aLabel: "On hand",
                bLabel: "Minimum",
              }))}
          />
        </ChartCard>
      </div>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading items…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-2">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Items</div><div className="text-2xl font-bold">{totals.items}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Active</div><div className="text-2xl font-bold">{totals.active}</div></Card>
          </div>
          {error && <Card className="mb-4 border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</Card>}
          {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-3 text-sm text-teal-800">{notice}</Card>}
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Add item</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div><label className={labelCls}>Company</label>
                <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Name</label>
                <input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Safety Shoes" /></div>
              <div><label className={labelCls}>Category</label>
                <select className={inputCls} value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })}>
                  <option value="">Choose…</option>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Unit</label>
                <select className={inputCls} value={form.unitId} onChange={(e) => setForm({ ...form, unitId: e.target.value })}>
                  <option value="">Choose…</option>
                  {units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}
                </select></div>
              <div><label className={labelCls}>Min. stock</label>
                <input type="number" min="0" className={inputCls} value={form.minStock} onChange={(e) => setForm({ ...form, minStock: e.target.value })} /></div>
              <div><label className={labelCls}>Re-issue interval (days, empty = none)</label>
                <input type="number" min="1" className={inputCls} value={form.reissueIntervalDays} onChange={(e) => setForm({ ...form, reissueIntervalDays: e.target.value })} placeholder="e.g. 120 (uniform), 180 (boots)" /></div>
              <div className="md:col-span-2"><label className={labelCls}>Description</label>
                <input className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
              <div><label className={labelCls}>Variants (comma-separated, optional)</label>
                <input className={inputCls} value={form.variants} onChange={(e) => setForm({ ...form, variants: e.target.value })} placeholder="Size 42, Size 43, Size 44" /></div>
            </div>
            <button className={`${btnPrimary} mt-4`} onClick={submit}>Add item</button>
            <p className="mt-2 text-xs text-slate-500">The stockable unit is an item + one variant — variants are never fixed size columns.</p>
          </Card>
          <Card className="mb-5 p-4">
            <h2 className="mb-3 text-sm font-semibold">Add a variant to an existing item</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <div><label className={labelCls}>Item</label>
                <select className={inputCls} value={variantForm.itemId} onChange={(e) => setVariantForm({ ...variantForm, itemId: e.target.value })}>
                  <option value="">Choose…</option>
                  {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select></div>
              <div><label className={labelCls}>Variant label</label>
                <input className={inputCls} value={variantForm.label} onChange={(e) => setVariantForm({ ...variantForm, label: e.target.value })} placeholder="Size 43" /></div>
              <div className="flex items-end"><button className={btnSecondary} onClick={addVariant}>Add variant</button></div>
            </div>
          </Card>
          <Card className="p-4">
            {items.length === 0 ? (
              <p className="text-sm text-slate-500">No items yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Item</th><th className="py-2 pr-2">Category</th><th className="py-2 pr-2">Unit</th>
                      <th className="py-2 pr-2">Variants</th><th className="py-2 pr-2 text-right">Min. stock</th>
                      <th className="py-2 pr-2 text-right">Re-issue interval</th><th className="py-2">Status</th><th className="py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((i) => (
                      <tr key={i.id} className="border-b last:border-0">
                        <td className="py-2 pr-2 font-medium">{i.name}{i.description ? <div className="text-xs font-normal text-slate-500">{i.description}</div> : null}</td>
                        <td className="py-2 pr-2">{i.category_label ?? "—"}</td>
                        <td className="py-2 pr-2">{i.unit_label ?? "—"}</td>
                        <td className="py-2 pr-2">{i.variants.filter((v) => v.is_active).map((v) => v.label).join(", ") || "—"}</td>
                        <td className="py-2 pr-2 text-right">{i.min_stock}</td>
                        <td className="py-2 pr-2 text-right">{i.reissue_interval_days ? `${i.reissue_interval_days} days` : "—"}</td>
                        <td className="py-2">{i.is_active ? <span className="rounded bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">Active</span> : <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">Inactive</span>}</td>
                        <td className="py-2 text-right"><button className={btnSecondary} onClick={async () => await toggleActive(i)}>{i.is_active ? "Deactivate" : "Reactivate"}</button></td>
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
