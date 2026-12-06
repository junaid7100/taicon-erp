"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Holding {
  employee_id: string; employee_name: string | null; employee_code: string | null;
  item_id: string; item_name: string; category_label: string | null; unit_label: string | null;
  variant_id: string | null; variant_label: string | null;
  issued: number; returned_good: number; returned_damaged: number; held: number;
}
interface Employee { id: string; employee_code: string; full_name: string }

export default function EmployeeHoldingsPage() {
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [totals, setTotals] = useState({ rows: 0, employees: 0, held: 0 });
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState("");
  const [loading, setLoading] = useState(true);

  const load = (emp: string) => {
    setLoading(true);
    fetch(`/api/inventory/employee-holdings${emp ? `?employeeId=${emp}` : ""}`).then((r) => r.json()).then((d) => {
      setHoldings(d.holdings || []);
      setTotals(d.totals || { rows: 0, employees: 0, held: 0 });
      setEmployees(d.employees || []);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(""); }, []);
  useEffect(() => { load(employeeId); }, [employeeId]);

  return (
    <div>
      <PageHeader title="Employee holdings" subtitle="Issued minus returned, per employee. Good returns reduce holdings; Damaged returns also reduce holdings (the item left the employee) but do not restock.">
      <a className={btnSecondary} href="/api/exports/inventory?format=csv&kind=holdings">CSV</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=xlsx&kind=holdings">Excel</a>
      <a className={btnSecondary} href="/api/exports/inventory?format=pdf&kind=holdings">PDF</a>
      </PageHeader>
      <Card className="mb-5 p-4">
        <label className={labelCls}>Employee</label>
        <select className={inputCls} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
          <option value="">All employees</option>
          {employees.map((e) => <option key={e.id} value={e.id}>{e.employee_code} — {e.full_name}</option>)}
        </select>
      </Card>
      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading holdings…</Card>
      ) : (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-3">
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Holding rows</div><div className="text-2xl font-bold">{totals.rows}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Employees holding items</div><div className="text-2xl font-bold">{totals.employees}</div></Card>
            <Card className="p-4"><div className="text-xs uppercase tracking-wide text-slate-500">Units held</div><div className="text-2xl font-bold">{totals.held}</div></Card>
          </div>
          <Card className="p-4">
            {holdings.length === 0 ? (
              <p className="text-sm text-slate-500">Nobody holds any items.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-2">Employee</th><th className="py-2 pr-2">Item</th><th className="py-2 pr-2">Variant</th>
                      <th className="py-2 pr-2 text-right">Issued</th><th className="py-2 pr-2 text-right">Returned (Good)</th>
                      <th className="py-2 pr-2 text-right">Returned (Damaged)</th><th className="py-2 pr-2 text-right">Held</th>
                    </tr>
                  </thead>
                  <tbody>
                    {holdings.map((h) => (
                      <tr key={`${h.employee_id}-${h.item_id}-${h.variant_id ?? ""}`} className="border-b last:border-0">
                        <td className="py-2 pr-2">{h.employee_name} <span className="text-xs text-slate-500">({h.employee_code})</span></td>
                        <td className="py-2 pr-2 font-medium">{h.item_name}</td>
                        <td className="py-2 pr-2">{h.variant_label ?? "—"}</td>
                        <td className="py-2 pr-2 text-right">{h.issued}</td>
                        <td className="py-2 pr-2 text-right">{h.returned_good}</td>
                        <td className="py-2 pr-2 text-right">{h.returned_damaged}</td>
                        <td className="py-2 pr-2 text-right font-semibold">{h.held}</td>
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
