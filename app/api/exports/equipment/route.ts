import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  listEquipment, computeTimesheet, equipmentCsvRow, timesheetCsvRow,
  EQUIPMENT_CSV_COLUMNS, TIMESHEET_CSV_COLUMNS, isValidMonth,
  listEquipmentAttendance, equipmentAttendanceCsvRow, EQUIPMENT_ATTENDANCE_CSV_COLUMNS,
  listVendors, getVendor, vendorAccount, vendorAccountCsvRow, VENDOR_ACCOUNT_CSV_COLUMNS,
} from "@/lib/equipment";

// Equipment exports — spec §15. Reuses the Chunk 0 export helpers.
// kind=register: the equipment register. kind=timesheet: the monthly
// timesheet (live computation, non-VAT first then VAT). kind=attendance
// (Chunk 8): the equipment-attendance register. kind=vendor-account
// (Chunk 8): the spec §10.3 vendor account for the month. Admin /
// Finance / Chief Admin — except kind=attendance, which follows the
// attendance register (Admin / Chief Admin only: Finance reads
// timesheets, not attendance).
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope (same as the payroll export, Chunk 2).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;
const ATTENDANCE_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind") || "register";
  if (!["register", "timesheet", "attendance", "vendor-account"].includes(kind)) {
    return error("kind must be register, timesheet, attendance or vendor-account", 400);
  }
  const auth = await requireRoles([...(kind === "attendance" ? ATTENDANCE_ROLES : ROLES)]);
  if ("response" in auth) return auth.response;
  const format = q.get("format") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const companyId = q.get("companyId") || undefined;
  const vendorId = q.get("vendorId") || undefined;
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "register") {
    const equipment = await listEquipment({ companyId, vendorId });
    rows = equipment.map(equipmentCsvRow);
    columns = [...EQUIPMENT_CSV_COLUMNS];
    name = "equipment-register";
  } else if (kind === "timesheet") {
    const month = q.get("month") || new Date().toISOString().slice(0, 7);
    if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
    const equipment = await listEquipment({ companyId, vendorId });
    rows = await Promise.all(equipment.map(async (e) => timesheetCsvRow(await computeTimesheet(e.id, month))));
    columns = [...TIMESHEET_CSV_COLUMNS];
    name = `equipment-timesheet-${month}`;
  } else if (kind === "attendance") {
    const month = q.get("month") || undefined;
    if (month && !isValidMonth(month)) return error("month must be YYYY-MM", 400);
    const equipmentId = q.get("equipmentId") || undefined;
    rows = (await listEquipmentAttendance({ companyId, equipmentId, month })).map(equipmentAttendanceCsvRow);
    columns = [...EQUIPMENT_ATTENDANCE_CSV_COLUMNS];
    name = month ? `equipment-attendance-${month}` : "equipment-attendance";
  } else {
    const month = q.get("month") || new Date().toISOString().slice(0, 7);
    if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
    let vendors;
    if (vendorId) {
      const v = await getVendor(vendorId);
      if (!v) return error("Vendor not found", 404);
      vendors = [v];
    } else {
      vendors = await listVendors(companyId);
    }
    rows = await Promise.all(vendors.map(async (v) => vendorAccountCsvRow(v, await vendorAccount(v.id, month))));
    columns = [...VENDOR_ACCOUNT_CSV_COLUMNS];
    name = `vendor-accounts-${month}`;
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
