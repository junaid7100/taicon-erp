import { getDb } from "@/lib/db";
import { requireRoles, error } from "@/lib/api";
import { getPayrollLines, monthLabel, SALARY_CSV_COLUMNS, salaryCsvRow, type PayrollLineRow } from "@/lib/payroll";
import type { ExportFormat } from "@/lib/exports";

// Salary export — spec §15. The salary CSV format was designed in Chunk 2
// (no existing format was supplied): see SALARY_CSV_COLUMNS in
// lib/payroll.ts and chunks/02-attendance-payroll.md. One row per employee
// per run; ?employeeId= exports a single-employee salary slip instead.
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const runId = q.get("runId") || "";
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const run = await getDb()
    .prepare("SELECT r.*, c.name AS company_name FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id WHERE r.id = ?")
    .get(runId) as Record<string, unknown> | undefined;
  if (!run) return error("Payroll run not found (runId is required)", 404);
  const month = `${run.year}-${String(run.month as number).padStart(2, "0")}`;
  const label = monthLabel(month);
  let lines: PayrollLineRow[] = await getPayrollLines(runId);
  const employeeId = q.get("employeeId") || "";
  if (employeeId) lines = lines.filter((l) => l.employee_id === employeeId);
  const columns = [...SALARY_CSV_COLUMNS];
  const data = lines.map((l) => salaryCsvRow(l, label));
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  const base = employeeId && lines[0] ? `salary-slip-${lines[0].employee_code}-${month}` : `salary-${month}`;
  const ext = format === "xlsx" ? "xlsx" : format;
  let body: Buffer | string;
  if (format === "csv") body = toCSV(data, columns);
  else if (format === "xlsx") body = await toExcel(data, columns, "Salary");
  else body = await toPDF(`TAICON ERP — Salary ${label}`, data, columns);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="${base}.${ext}"`,
    },
  });
}
