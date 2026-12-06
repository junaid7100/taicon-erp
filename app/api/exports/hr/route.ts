import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  DOCUMENT_SELECT, withExpiry, documentCsvRow, historyCsvRow,
  DOCUMENT_CSV_COLUMNS, HISTORY_CSV_COLUMNS, type DocumentRow, type HistoryCsvInput,
} from "@/lib/hr";
import {
  ATTENDANCE_SELECT, attendanceCsvRow, ATTENDANCE_CSV_COLUMNS,
  isValidMonth, monthRange,
} from "@/lib/payroll";

// HR exports — spec §15 (Chunk 8: the HR chunk built the registers but
// no exports for them). Any signed-in role, matching the underlying
// register GETs (which are requireAuth). Lazy import: pdfkit / exceljs
// break Next's page-data collection when loaded at module scope.
// kind=attendance: daily attendance (month + employeeId filters).
// kind=documents: the employee-document register (state filter).
// kind=expiry: documents falling due in the month (same "due" rule as
// GET /api/hr/expiry). kind=history: the employee-history trail.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "attendance";
  if (!["attendance", "documents", "expiry", "history"].includes(kind)) {
    return error("kind must be attendance, documents, expiry or history", 400);
  }
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const db = getDb();
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "attendance") {
    const { start, end } = monthRange(month);
    const employeeId = q.get("employeeId") || "";
    const where = employeeId ? "WHERE a.employee_id = ? AND a.work_date >= ? AND a.work_date <= ?" : "WHERE a.work_date >= ? AND a.work_date <= ?";
    const params = employeeId ? [employeeId, start, end] : [start, end];
    const att = await db.prepare(`SELECT ${ATTENDANCE_SELECT} ${where} ORDER BY a.work_date, e.employee_code`).all(...params) as unknown as Parameters<typeof attendanceCsvRow>[0][];
    rows = att.map(attendanceCsvRow);
    columns = [...ATTENDANCE_CSV_COLUMNS];
    name = `attendance-${month}`;
  } else if (kind === "documents") {
    const state = q.get("state") || "";
    const docs = await db.prepare(`SELECT ${DOCUMENT_SELECT} WHERE d.is_active = 1 ORDER BY d.expiry_date`).all() as unknown as Omit<DocumentRow, "state" | "days_to_expiry">[];
    const withStates = docs.map(withExpiry).filter((d) => !state || d.state === state);
    rows = withStates.map(documentCsvRow);
    columns = [...DOCUMENT_CSV_COLUMNS];
    name = "employee-documents";
  } else if (kind === "expiry") {
    const { start, end } = monthRange(month);
    const docs = await db.prepare(`SELECT ${DOCUMENT_SELECT} WHERE d.is_active = 1 AND d.expiry_date IS NOT NULL ORDER BY d.expiry_date`).all() as unknown as Omit<DocumentRow, "state" | "days_to_expiry">[];
    const due = docs.map(withExpiry).filter((d) => d.expiry_date! >= start && d.expiry_date! <= end);
    rows = due.map(documentCsvRow);
    columns = [...DOCUMENT_CSV_COLUMNS];
    name = `document-expiry-${month}`;
  } else {
    const employeeId = q.get("employeeId") || "";
    const where = employeeId ? "WHERE h.employee_id = ?" : "";
    const params = employeeId ? [employeeId] : [];
    const hist = await db.prepare(
      `SELECT h.*, e.full_name AS employee_name, e.employee_code AS employee_code
       FROM employee_history h LEFT JOIN employees e ON e.id = h.employee_id
       ${where} ORDER BY h.created_at DESC`
    ).all(...params) as unknown as HistoryCsvInput[];
    rows = hist.map(historyCsvRow);
    columns = [...HISTORY_CSV_COLUMNS];
    name = "employee-history";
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
