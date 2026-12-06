"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Summary {
  month: string; label: string; receipts: number; receiptQuantity: number; receiptCost: number;
  issues: number; issueQuantity: number; returns: number; returnedGoodQuantity: number;
  returnedDamagedQuantity: number; adjustments: number; adjustmentQuantity: number;
  byDay: { date: string; received: number; issued: number; returnedGood: number; returnedDamaged: number; adjustments: number; receiptCost: number }[];
}

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function MonthlyInventoryPage() {
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    fetch(`/api/inventory/monthly?month=${month}`).then((r) => r.json()).then((d) => setSummary(d.summary || null)).catch(() => {}).finally(() => setLoading(false));
  }, [month]);

  return (
    <div>
      <PageHeader title="Monthly inventory" subtitle="Receipts, issues, returns and adjustments for one month." />
      <Card className="mb-5 p-4">
        <label className={labelCls}>Month</label>
        <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
      </Card>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : !summary ? (
        <Card className="p-6 text-sm text-slate-500">No data for this month.</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Receipts ({summary.label})</div><div className="text-2xl font-bold">{summary.receipts}</div><div className="text-xs text-slate-500">{summary.receiptQuantity} units · {sar(summary.receiptCost)}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Issues</div><div className="text-2xl font-bold">{summary.issues}</div><div className="text-xs text-slate-500">{summary.issueQuantity} units issued</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Returns</div><div className="text-2xl font-bold">{summary.returns}</div><div className="text-xs text-slate-500">Good {summary.returnedGoodQuantity} · Damaged {summary.returnedDamagedQuantity}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Adjustments</div><div className="text-2xl font-bold">{summary.adjustments}</div><div className="text-xs text-slate-500">Net {summary.adjustmentQuantity} units</div></Card>
          </div>
          <Card className="p-4">
            {summary.byDay.length === 0 ? (
              <p className="text-sm text-slate-500">No inventory movement in {summary.label}.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Day</th><th className="py-2 pr-2 text-right">Received</th>
                      <th className="py-2 pr-2 text-right">Issued</th><th className="py-2 pr-2 text-right">Returned (Good)</th>
                      <th className="py-2 pr-2 text-right">Damaged</th><th className="py-2 pr-2 text-right">Adjustments</th>
                      <th className="py-2 pr-2 text-right">Purchase cost</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.byDay.map((d) => (
                      <tr key={d.date} className="border-b last:border-0">
                        <td className="py-2 pr-2">{formatDateShort(d.date)}</td>
                        <td className="py-2 pr-2 text-right">{d.received}</td>
                        <td className="py-2 pr-2 text-right">{d.issued}</td>
                        <td className="py-2 pr-2 text-right">{d.returnedGood}</td>
                        <td className="py-2 pr-2 text-right">{d.returnedDamaged}</td>
                        <td className="py-2 pr-2 text-right">{d.adjustments}</td>
                        <td className="py-2 pr-2 text-right">{sar(d.receiptCost)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">
              Purchase cost is the cost of the month&apos;s receipts — each receipt is also a Chunk 3 expense, so the same purchase is counted once as a project cost and once as stock.
            </p>
          </Card>
        </>
      )}
    </div>
  );
}
