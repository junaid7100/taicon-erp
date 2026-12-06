"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";

// All-reports index (Chunk 8, spec §15.1) — every register doubles as a
// report. Each row links to its register page AND its exports
// (CSV / Excel / PDF). Export links carry the current month where the
// export route supports it; the ledger monthly export carries the
// month's from/to range. Salary exports are per payroll run, so that
// row points at the Payroll register instead of a direct link.
// Export links are shown only for roles that may use that export — the
// API enforces the same boundary server-side, so hiding a link here is
// cosmetic only.
type Role = "HR" | "FINANCE" | "ADMIN" | "CHIEF_ADMIN";
const ALL: Role[] = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"];
const FIN = ["FINANCE", "CHIEF_ADMIN"] as Role[];
const OPS = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as Role[];
const ADM = ["ADMIN", "CHIEF_ADMIN"] as Role[];

interface ReportExport { label: string; base: string; roles: Role[] }
interface ReportRow {
  name: string;
  description: string;
  href: string;
  exports?: ReportExport[];
  noExportNote?: string;
}
interface ReportGroup { title: string; rows: ReportRow[] }

function monthParams(month: string) {
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return { month, from: `${month}-01`, to: `${month}-${String(lastDay).padStart(2, "0")}` };
}

function groupsFor(month: string): ReportGroup[] {
  const { from, to } = monthParams(month);
  const hr = (base: string): ReportExport[] => [{ label: "Export", base, roles: ALL }];
  const fin = (base: string): ReportExport[] => [{ label: "Export", base, roles: FIN }];
  const ops = (base: string): ReportExport[] => [{ label: "Export", base, roles: OPS }];
  return [
    {
      title: "HR",
      rows: [
        { name: "Employees", description: "Employee master register, with missing-document flags.", href: "/hr/employees", exports: hr("/api/exports/employees") },
        { name: "Daily attendance", description: "Attendance by employee and day, with duties (overtime, Friday, watchman).", href: "/hr/attendance", exports: hr(`/api/exports/hr?kind=attendance&month=${month}`) },
        { name: "Monthly attendance", description: "Monthly attendance totals per employee.", href: "/hr/attendance/monthly", exports: hr(`/api/exports/hr?kind=attendance&month=${month}`) },
        { name: "Employee documents", description: "All employee documents with 30-day expiry states.", href: "/hr/documents", exports: hr("/api/exports/hr?kind=documents") },
        { name: "Document expiry", description: "Documents falling due in the month, with lapsed and still-valid counts.", href: "/hr/documents/monthly", exports: hr(`/api/exports/hr?kind=expiry&month=${month}`) },
        { name: "Employee history", description: "Transfers, status changes, document replacements, edits and salary changes.", href: "/hr/employees", exports: hr("/api/exports/hr?kind=history") },
        { name: "Exit workers", description: "Employees with EXIT status — the Employees export carries the Status column.", href: "/hr/employees", exports: hr("/api/exports/employees") },
      ],
    },
    {
      title: "Finance",
      rows: [
        { name: "Petty cash", description: "Allocations with live balances (allocated − spent).", href: "/finance/petty-cash", exports: fin("/api/exports/finance?kind=petty-cash") },
        { name: "Expenses — VAT / non-VAT", description: "Project expenses and direct payments, with VAT split.", href: "/finance/expenses", exports: fin("/api/exports/expenses") },
        { name: "Direct payments", description: "Project expenses paid directly (not from petty cash).", href: "/finance/expenses", exports: fin("/api/exports/expenses?kind=project") },
        { name: "Company G&A", description: "General & administrative expenses (company level only, never a project cost).", href: "/finance/g-and-a", exports: fin("/api/exports/expenses?kind=ganda") },
        {
          name: "Advances & deductions", description: "Worker advances with outstanding amounts, and deductions with their applied state.", href: "/finance/advances-deductions",
          exports: [
            { label: "Advances", base: "/api/exports/finance?kind=advances", roles: FIN },
            { label: "Deductions", base: "/api/exports/finance?kind=deductions", roles: FIN },
          ],
        },
        { name: "Salary slips & summaries", description: "Salary per payroll run — one export per run, from the Payroll register.", href: "/finance/payroll", noExportNote: "Per payroll run — open Payroll and export from the run." },
        { name: "Money in / out", description: "The ledger statement — every money event once, by date.", href: "/finance/ledger", exports: fin("/api/exports/ledger?kind=ledger") },
        { name: "Money in / out — monthly", description: "The ledger statement for the current month.", href: "/finance/ledger/monthly", exports: fin(`/api/exports/ledger?kind=ledger&from=${from}&to=${to}`) },
        { name: "Budget vs actual", description: "Budgets against ledger actuals for the month.", href: "/finance/budgets", exports: fin(`/api/exports/finance?kind=budgets&month=${month}`) },
        { name: "Vendor balance", description: "Rental vendor accounts — gross rent, deductions, advances, payable, paid, balance.", href: "/equipment/vendors", exports: ops(`/api/exports/equipment?kind=vendor-account&month=${month}`) },
      ],
    },
    {
      title: "Equipment",
      rows: [
        { name: "Equipment register", description: "Rented and company-owned equipment, rates and allocations.", href: "/equipment", exports: ops("/api/exports/equipment?kind=register") },
        { name: "Equipment attendance", description: "Daily attendance per asset, with the classified day type.", href: "/equipment/attendance", exports: [{ label: "Export", base: `/api/exports/equipment?kind=attendance&month=${month}`, roles: ADM }] },
        { name: "Timesheets", description: "Monthly timesheets — utilisation, effective cost per used day, idle expense.", href: "/equipment/timesheets", exports: ops(`/api/exports/equipment?kind=timesheet&month=${month}`) },
        { name: "Vendor accounts", description: "Vendor-wise rental balance for the month.", href: "/equipment/vendors", exports: ops(`/api/exports/equipment?kind=vendor-account&month=${month}`) },
        { name: "Vendor deductions", description: "Repair / other deductions recorded against vendors — carried on the vendor-account export.", href: "/equipment/vendors", exports: ops(`/api/exports/equipment?kind=vendor-account&month=${month}`) },
      ],
    },
    {
      title: "Inventory",
      rows: [
        { name: "Stock balance", description: "Computed balances per store / item / variant, with low-stock flags.", href: "/inventory", exports: ops("/api/exports/inventory?kind=stock") },
        { name: "Items", description: "Item master data — minimum stock and re-issue intervals.", href: "/inventory/items", exports: ops("/api/exports/inventory?kind=items") },
        { name: "Receipts", description: "Goods received into stores, with purchase cost.", href: "/inventory/receipts", exports: ops(`/api/exports/inventory?kind=receipts&month=${month}`) },
        { name: "Issues & issue history", description: "Items issued to employees, with early-issue flags.", href: "/inventory/issues", exports: ops(`/api/exports/inventory?kind=issues&month=${month}`) },
        { name: "Returns", description: "Returns by employee — Good returns restock, Damaged do not.", href: "/inventory/returns", exports: ops(`/api/exports/inventory?kind=returns&month=${month}`) },
        { name: "Adjustments", description: "API-only stock corrections, with reasons.", href: "/inventory/adjustments", exports: [{ label: "Export", base: `/api/exports/inventory?kind=adjustments&month=${month}`, roles: ADM }] },
        { name: "Employee-held items", description: "What each employee currently holds (issued − returned).", href: "/inventory/employee-holdings", exports: ops("/api/exports/inventory?kind=holdings") },
        { name: "Monthly view", description: "Monthly inventory movement summary.", href: "/inventory/monthly", exports: ops("/api/exports/inventory?kind=stock") },
      ],
    },
    {
      title: "Structures",
      rows: [
        { name: "Structures", description: "Structures with type, weight, progress status and claimed total.", href: "/structures", exports: ops("/api/exports/structures?kind=structures") },
        { name: "Progress", description: "Progress entries per structure / work component — the Claimed column shows what is still unclaimed.", href: "/structures/progress", exports: ops("/api/exports/structures?kind=progress") },
        { name: "Claims received", description: "Payments received per structure / work component.", href: "/structures/claims", exports: ops("/api/exports/structures?kind=claims") },
        { name: "Payments received — monthly", description: "Claims received in the month, by day.", href: "/structures/claims/monthly", exports: ops(`/api/exports/structures?kind=claims&month=${month}`) },
        { name: "Unclaimed progress", description: "Progress with no matching claim — read the Progress export: entries whose Claimed column is below the work done.", href: "/structures/progress", exports: ops("/api/exports/structures?kind=progress") },
      ],
    },
    {
      title: "Profitability",
      rows: [
        { name: "Project P&L", description: "Project revenue − project costs, per project, from the ledger.", href: "/reports/project-pnl", exports: fin("/api/exports/ledger?kind=project-pnl") },
        { name: "Company P&L", description: "Sum of a company's Project P&L − Company G&A.", href: "/reports/company-pnl", exports: fin("/api/exports/ledger?kind=company-pnl") },
        { name: "Consolidated", description: "Management roll-up of TAICON, BTIC and Island — never a merger of the legal entities.", href: "/reports/consolidated", exports: fin("/api/exports/ledger?kind=consolidated") },
      ],
    },
    {
      title: "Administration",
      rows: [
        { name: "Audit trail", description: "Every action with the real actor name, old and new values.", href: "/administration/audit", exports: hr("/api/exports/audit") },
        { name: "Master data", description: "All 13 configurable lists with their values and active flags.", href: "/administration/master-data", exports: hr("/api/exports/master-data") },
        { name: "Approvals", description: "Change requests with old value, new value, reason and decision.", href: "/administration/approvals", exports: hr("/api/exports/approvals") },
        { name: "Company documents", description: "Company certificates (CR, Zakat, GOSI, …) with 30-day expiry states.", href: "/company/documents", exports: ops("/api/exports/company-documents") },
      ],
    },
  ];
}

function exportHref(base: string, format: string) {
  return `${base}${base.includes("?") ? "&" : "?"}format=${format}`;
}

export default function ReportsPage() {
  const [role, setRole] = useState<Role | null>(null);
  const [month] = useState(() => new Date().toISOString().slice(0, 7));

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => setRole((d.user?.role ?? null) as Role | null))
      .catch(() => {});
  }, []);

  const groups = groupsFor(month);

  return (
    <div>
      <PageHeader
        title="All reports"
        subtitle="Every register doubles as a report — exports use the current filters. Export links below carry the current month where the export supports it."
      />
      {groups.map((g) => (
        <Card key={g.title} className="mb-5 p-5">
          <h2 className="font-semibold text-slate-900">{g.title}</h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-2 pr-3 font-medium">Report</th>
                  <th className="py-2 pr-3 font-medium">Register</th>
                  <th className="py-2 font-medium">Exports</th>
                </tr>
              </thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.name} className="border-b border-slate-100 align-top last:border-0">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-800">{r.name}</div>
                      <div className="text-xs text-slate-500">{r.description}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <Link href={r.href} className="font-medium text-teal-700">Open →</Link>
                    </td>
                    <td className="py-2.5">
                      {r.noExportNote ? (
                        <span className="text-xs text-slate-500">{r.noExportNote}</span>
                      ) : !role ? (
                        <span className="text-xs text-slate-400">Loading…</span>
                      ) : (
                        (r.exports || []).map((e) => {
                          const allowed = e.roles.includes(role);
                          if (!allowed) {
                            return (
                              <span key={e.label} className="block text-xs text-slate-400">
                                {e.label}: not available for your role
                              </span>
                            );
                          }
                          return (
                            <span key={e.label} className="block">
                              {e.label !== "Export" && <span className="text-xs text-slate-500">{e.label}: </span>}
                              <a className="font-medium text-teal-700" href={exportHref(e.base, "csv")}>CSV</a>
                              {" · "}
                              <a className="font-medium text-teal-700" href={exportHref(e.base, "xlsx")}>Excel</a>
                              {" · "}
                              <a className="font-medium text-teal-700" href={exportHref(e.base, "pdf")}>PDF</a>
                            </span>
                          );
                        })
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ))}
    </div>
  );
}
