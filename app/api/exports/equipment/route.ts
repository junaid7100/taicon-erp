import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  listEquipment, computeTimesheet, equipmentCsvRow, timesheetCsvRow,
  EQUIPMENT_CSV_COLUMNS, TIMESHEET_CSV_COLUMNS, isValidMonth,
} from "@/lib/equipment";

// Equipment exports — spec §15. Reuses the Chunk 0 export helpers.
// kind=register: the equipment register. kind=timesheet: the monthly
// timesheet (live computation, non-VAT first then VAT). Admin / Finance /
// Chief Admin.
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope (same as the payroll export, Chunk 2).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = q.get("format") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "register";
  if (kind !== "register" && kind !== "timesheet") return error("kind must be register or timesheet", 400);
  const companyId = q.get("companyId") || undefined;
  const vendorId = q.get("vendorId") || undefined;
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "register") {
    const equipment = listEquipment({ companyId, vendorId });
    rows = equipment.map(equipmentCsvRow);
    columns = [...EQUIPMENT_CSV_COLUMNS];
    name = "equipment-register";
  } else {
    const month = q.get("month") || new Date().toISOString().slice(0, 7);
    if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
    const equipment = listEquipment({ companyId, vendorId });
    rows = equipment.map((e) => timesheetCsvRow(computeTimesheet(e.id, month)));
    columns = [...TIMESHEET_CSV_COLUMNS];
    name = `equipment-timesheet-${month}`;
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
