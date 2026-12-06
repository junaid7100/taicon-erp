"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnSecondary } from "@/components/ui";

interface StockRow {
  store_id: string; store_name: string | null; item_id: string; item_name: string;
  category_label: string | null; unit_label: string | null; variant_id: string | null;
  variant_label: string | null; received: number; issued: number; returnedGood: number;
  returnedDamaged: number; adjustments: number; balance: number; min_stock: number; low_stock: boolean;
}

export default function StockPage() {
  const [rows, setRows] = useState<StockRow[]>([]);
  const [totals, setTotals] = useState({ rows: 0, lowStock: 0, received: 0, issued: 0, returnedGood: 0, returnedDamaged: 0, adjustments: 0, balance: 0 });
  const [loading, setLoading] = useState(true);
  const [lowOnly, setLowOnly] = useState(false);

  const load = () => {
    setLoading(true);
    fetch(`/api/inventory${lowOnly ? "?lowStockOnly=1" : ""}`).then((r) => r.json()).then((d) => {
      setRows(d.stock || []);
      setTotals(d.totals || { rows: 0, lowStock: 0, received: 0, issued: 0, returnedGood: 0, returnedDamaged: 0, adjustments: 0, balance: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, [lowOnly]);

  const lowRows = rows.filter((r) => r.low_stock);
  return (
    <div>
      <PageHeader title="Stock" subtitle="Company-level stock by item/variant and store. Balance = Received − Issued + Returned (Good) + Adjustments.">
        <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=stock">CSV</a>
        <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=stock">Excel</a>
        <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=stock">PDF</a>
      </PageHeader>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading stock…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Stock rows</div><div className="text-2xl font-bold">{totals.rows}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Low stock</div><div className={`text-2xl font-bold ${totals.lowStock ? "text-red-700" : ""}`}>{totals.lowStock}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Received</div><div className="text-2xl font-bold">{totals.received}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Balance on hand</div><div className="text-2xl font-bold">{totals.balance}</div></Card>
          </div>
          {lowRows.length > 0 && (
            <Card className="mb-5 border-red-200 bg-red-50 p-4">
              <div className="text-sm font-semibold text-red-800">Low-stock alert — {lowRows.length} row{lowRows.length === 1 ? "" : "s"} at or below min. stock</div>
              <ul className="mt-2 list-disc pl-5 text-sm text-red-700">
                {lowRows.map((r) => (
                  <li key={`${r.store_id}-${r.item_id}-${r.variant_id ?? ""}`}>
                    {r.item_name}{r.variant_label ? ` (${r.variant_label})` : ""} at {r.store_name}: balance {r.balance}, min. stock {r.min_stock}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card className="p-4">
            <label className="mb-3 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
              Show low-stock rows only
            </label>
            {rows.length === 0 ? (
              <p className="text-sm text-slate-500">No stock rows yet — record a receipt first.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Store</th><th className="py-2 pr-2">Item</th><th className="py-2 pr-2">Variant</th>
                      <th className="py-2 pr-2 text-right">Received</th><th className="py-2 pr-2 text-right">Issued</th>
                      <th className="py-2 pr-2 text-right">Returned (Good)</th><th className="py-2 pr-2 text-right">Damaged</th>
                      <th className="py-2 pr-2 text-right">Adjustments</th><th className="py-2 pr-2 text-right">Balance</th>
                      <th className="py-2 pr-2 text-right">Min. stock</th><th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={`${r.store_id}-${r.item_id}-${r.variant_id ?? ""}`} className="border-b last:border-0">
                        <td className="py-2 pr-2">{r.store_name}</td>
                        <td className="py-2 pr-2 font-medium">{r.item_name}</td>
                        <td className="py-2 pr-2">{r.variant_label ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{r.received}</td>
                        <td className="py-2 pr-2 text-right">{r.issued}</td>
                        <td className="py-2 pr-2 text-right">{r.returnedGood}</td>
                        <td className="py-2 pr-2 text-right">{r.returnedDamaged}</td>
                        <td className="py-2 pr-2 text-right">{r.adjustments}</td>
                        <td className="py-2 pr-2 text-right font-semibold">{r.balance}</td>
                        <td className="py-2 pr-2 text-right">{r.min_stock}</td>
                        <td className="py-2">
                          {r.low_stock
                            ? <span className="rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">Low stock</span>
                            : <span className="rounded bg-teal-50 px-2 py-0.5 text-xs font-medium text-teal-800">OK</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">
              Damaged returns are shown but never restock — they are not available for re-issue. A row is low-stock when its balance is at or below the item&apos;s min. stock.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
