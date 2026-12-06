import { requireRoles, error } from "@/lib/api";
import { listExpenses, EXPENSE_CSV_COLUMNS, expenseCsvRow, type ExpenseFilters } from "@/lib/finance";
import type { ExportFormat } from "@/lib/exports";

// Expense register export — spec §15. One row per expense; ?kind=
// project (default: all), ganda, or project-only; same filters as the
// register (company, project, category, tax type, month, search).
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind");
  const filters: ExpenseFilters = {};
  if (kind === "ganda" || kind === "project") filters.kind = kind;
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  if (q.get("categoryId")) filters.categoryId = q.get("categoryId")!;
  if (q.get("gaCategoryId")) filters.gaCategoryId = q.get("gaCategoryId")!;
  if (q.get("taxType") === "VAT" || q.get("taxType") === "NON_VAT") filters.taxType = q.get("taxType") as "VAT" | "NON_VAT";
  if (q.get("month")) filters.month = q.get("month")!;
  if (q.get("from")) filters.from = q.get("from")!;
  if (q.get("to")) filters.to = q.get("to")!;
  if (q.get("search")) filters.search = q.get("search")!;
  const expenses = await listExpenses(filters);
  const columns = [...EXPENSE_CSV_COLUMNS];
  const data = expenses.map((e) => expenseCsvRow(e));
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  const base = kind === "ganda" ? "company-ga-expenses" : kind === "project" ? "project-expenses" : "expenses";
  const ext = format === "xlsx" ? "xlsx" : format;
  let body: Buffer | string;
  if (format === "csv") body = toCSV(data, columns);
  else if (format === "xlsx") body = await toExcel(data, columns, "Expenses");
  else body = await toPDF("TAICON ERP — Expense register", data, columns);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="${base}.${ext}"`,
    },
  });
}
