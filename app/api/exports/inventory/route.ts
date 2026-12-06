import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  stockRegister, listIssues, stockCsvRow, issueCsvRow,
  STOCK_CSV_COLUMNS, ISSUE_CSV_COLUMNS,
  listReceipts, receiptCsvRow, RECEIPT_CSV_COLUMNS,
  listReturns, returnCsvRow, RETURN_CSV_COLUMNS,
  listAdjustments, adjustmentCsvRow, ADJUSTMENT_CSV_COLUMNS,
  listItems, itemCsvRow, ITEM_CSV_COLUMNS,
  employeeHoldings, holdingCsvRow, HOLDING_CSV_COLUMNS,
  isValidMonth,
} from "@/lib/inventory";

// Inventory exports — spec §15: stock register + issues, CSV / Excel /
// PDF, reusing the Chunk 0 export helpers. Chunk 8 adds the registers
// the Inventory chunk left without an export: receipts, returns,
// adjustments, items and employee holdings.
// Admin / Finance / Chief Admin (HR reads the registers on screen; the
// export follows the same boundary as the equipment and payroll exports)
// — except kind=adjustments, which follows the adjustments register
// (Admin / Chief Admin only: adjustments are API-only corrections).
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope (same as the payroll and equipment exports).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;
const ADJUSTMENT_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;
const KINDS = ["stock", "issues", "receipts", "returns", "adjustments", "items", "holdings"] as const;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const kind = (q.get("kind") || "stock") as (typeof KINDS)[number];
  if (!KINDS.includes(kind)) return error("kind must be stock, issues, receipts, returns, adjustments, items or holdings", 400);
  const auth = await requireRoles([...(kind === "adjustments" ? ADJUSTMENT_ROLES : ROLES)]);
  if ("response" in auth) return auth.response;
  const format = q.get("format") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const companyId = q.get("companyId") || undefined;
  const storeId = q.get("storeId") || undefined;
  const itemId = q.get("itemId") || undefined;
  const month = q.get("month") || undefined;
  if (month && !isValidMonth(month)) return error("month must be YYYY-MM", 400);
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "stock") {
    rows = (await stockRegister({ companyId, storeId, itemId })).map(stockCsvRow);
    columns = [...STOCK_CSV_COLUMNS];
    name = "stock-register";
  } else if (kind === "issues") {
    rows = (await listIssues({ companyId, storeId, itemId, month })).map(issueCsvRow);
    columns = [...ISSUE_CSV_COLUMNS];
    name = "inventory-issues";
  } else if (kind === "receipts") {
    rows = (await listReceipts({ companyId, storeId, itemId, month })).map(receiptCsvRow);
    columns = [...RECEIPT_CSV_COLUMNS];
    name = "inventory-receipts";
  } else if (kind === "returns") {
    const condition = q.get("condition") || undefined;
    rows = (await listReturns({ companyId, storeId, itemId, month, condition })).map(returnCsvRow);
    columns = [...RETURN_CSV_COLUMNS];
    name = "inventory-returns";
  } else if (kind === "adjustments") {
    rows = (await listAdjustments({ companyId, storeId, itemId, month })).map(adjustmentCsvRow);
    columns = [...ADJUSTMENT_CSV_COLUMNS];
    name = "inventory-adjustments";
  } else if (kind === "items") {
    rows = (await listItems({ companyId, includeInactive: q.get("includeInactive") === "1" })).map(itemCsvRow);
    columns = [...ITEM_CSV_COLUMNS];
    name = "inventory-items";
  } else {
    const employeeId = q.get("employeeId") || undefined;
    rows = (await employeeHoldings({ employeeId, itemId })).map(holdingCsvRow);
    columns = [...HOLDING_CSV_COLUMNS];
    name = "employee-holdings";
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
