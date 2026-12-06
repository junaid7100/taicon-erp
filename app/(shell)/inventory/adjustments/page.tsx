"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnSecondary } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Adjustment {
  id: string; store_name: string | null; item_name: string; variant_label: string | null;
  adjustment_date: string; quantity: number; reason: string; created_by_name: string | null;
}

export default function AdjustmentsPage() {
  const [adjustments, setAdjustments] = useState<Adjustment[]>([]);
  const [totals, setTotals] = useState({ adjustments: 0, quantity: 0 });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/inventory/adjustments").then((r) => r.json()).then((d) => {
      setAdjustments(d.adjustments || []);
      setTotals(d.totals || { adjustments: 0, quantity: 0 });
    }).catch(() => {}).finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <PageHeader title="Adjustments" subtitle="Stock corrections. Adjustments are recorded through the API with a mandatory reason and a full audit entry — there is no create button on this page.">
      <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=adjustments">CSV</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=adjustments">Excel</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=adjustments">PDF</a>
      </PageHeader>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading adjustments…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-2">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Adjustments</div><div className="text-2xl font-bold">{totals.adjustments}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Net quantity</div><div className="text-2xl font-bold">{totals.quantity}</div></Card>
          </div>
          <Card className="p-4">
            {adjustments.length === 0 ? (
              <p className="text-sm text-slate-500">No adjustments recorded yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Date</th><th className="py-2 pr-2">Store</th><th className="py-2 pr-2">Item</th>
                      <th className="py-2 pr-2">Variant</th><th className="py-2 pr-2 text-right">Quantity</th>
                      <th className="py-2 pr-2">Reason</th><th className="py-2">Recorded by</th>
                    </tr>
                  </thead>
                  <tbody>
                    {adjustments.map((a) => (
                      <tr key={a.id} className="border-b last:border-0">
                        <td className="py-2 pr-2">{formatDateShort(a.adjustment_date)}</td>
                        <td className="py-2 pr-2">{a.store_name}</td>
                        <td className="py-2 pr-2 font-medium">{a.item_name}</td>
                        <td className="py-2 pr-2">{a.variant_label ?? "—"}</td>
                        <td className={`py-2 pr-2 text-right font-semibold ${a.quantity > 0 ? "text-teal-700" : "text-red-700"}`}>
                          {a.quantity > 0 ? `+${a.quantity}` : a.quantity}
                        </td>
                        <td className="py-2 pr-2">{a.reason}</td>
                        <td className="py-2">{a.created_by_name ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">
              A positive quantity adds stock, a negative quantity removes it. Every adjustment needs a reason and is written to the audit trail with the real actor name. Record adjustments with POST /api/inventory/adjustments (Admin / Chief Admin only).
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
