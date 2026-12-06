import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  listAllocations, pettyCashCsvRow, PETTY_CASH_CSV_COLUMNS,
} from "@/lib/finance";
import {
  advanceCsvRow, deductionCsvRow, ADVANCE_CSV_COLUMNS, DEDUCTION_CSV_COLUMNS,
  isValidMonth, type AdvanceCsvInput, type DeductionCsvInput,
} from "@/lib/payroll";
import { budgetVsActual, budgetCsvRow, BUDGET_CSV_COLUMNS } from "@/lib/ledger";

// Finance exports — spec §15 (Chunk 8: the Finance chunk built the
// registers but no exports for petty cash, advances/deductions or
// budgets). Finance / Chief Admin only, matching the underlying
// registers. Lazy import: pdfkit / exceljs break Next's page-data
// collection when loaded at module scope.
// kind=petty-cash: allocations with live balances.
// kind=advances: worker advances with outstanding amounts.
// kind=deductions: employee deductions with their applied state.
// kind=budgets: budget vs actual for the month (same comparison as
// GET /api/finance/budgets).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "petty-cash";
  if (!["petty-cash", "advances", "deductions", "budgets"].includes(kind)) {
    return error("kind must be petty-cash, advances, deductions or budgets", 400);
  }
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const db = getDb();
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "petty-cash") {
    rows = (await listAllocations()).map(pettyCashCsvRow);
    columns = [...PETTY_CASH_CSV_COLUMNS];
    name = "petty-cash";
  } else if (kind === "advances") {
    const employeeId = q.get("employeeId") || "";
    const where = employeeId ? "WHERE a.employee_id = ?" : "";
    const params = employeeId ? [employeeId] : [];
    const adv = await db.prepare(
      `SELECT a.*, e.full_name AS employee_name, e.employee_code AS employee_code
       FROM employee_advances a LEFT JOIN employees e ON e.id = a.employee_id
       ${where} ORDER BY a.advance_date DESC`
    ).all(...params) as unknown as AdvanceCsvInput[];
    rows = adv.map(advanceCsvRow);
    columns = [...ADVANCE_CSV_COLUMNS];
    name = "worker-advances";
  } else if (kind === "deductions") {
    const employeeId = q.get("employeeId") || "";
    const where = employeeId ? "WHERE d.employee_id = ?" : "";
    const params = employeeId ? [employeeId] : [];
    const ded = await db.prepare(
      `SELECT d.*, e.full_name AS employee_name, e.employee_code AS employee_code, t.label AS deduction_type_label
       FROM employee_deductions d LEFT JOIN employees e ON e.id = d.employee_id
       LEFT JOIN master_list_values t ON t.id = d.deduction_type_id
       ${where} ORDER BY d.deduction_date DESC`
    ).all(...params) as unknown as DeductionCsvInput[];
    rows = ded.map(deductionCsvRow);
    columns = [...DEDUCTION_CSV_COLUMNS];
    name = "employee-deductions";
  } else {
    const companyId = q.get("companyId") || undefined;
    const { rows: compared } = await budgetVsActual(month, { companyId });
    rows = compared.map(budgetCsvRow);
    columns = [...BUDGET_CSV_COLUMNS];
    name = `budgets-${month}`;
  }
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  let body: Buffer | string;
  if (format === "csv") body = toCSV(rows, columns);
  else if (format === "xlsx") body = await toExcel(rows, columns, name);
  else body = await toPDF(`TAICON ERP — ${name}`, rows, columns);
  return new NextResponse(body as unknown as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="${name}.${format === "xlsx" ? "xlsx" : format}"`,
    },
  });
}
