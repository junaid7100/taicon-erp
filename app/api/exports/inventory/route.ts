import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  stockRegister, listIssues, stockCsvRow, issueCsvRow,
  STOCK_CSV_COLUMNS, ISSUE_CSV_COLUMNS,
} from "@/lib/inventory";

// Inventory exports — spec §15: stock register + issues, CSV / Excel /
// PDF, reusing the Chunk 0 export helpers.
// Admin / Finance / Chief Admin (HR reads the registers on screen; the
// export follows the same boundary as the equipment and payroll exports).
// Lazy import: pdfkit / exceljs break Next's page-data collection when
// loaded at module scope (same as the payroll and equipment exports).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = q.get("format") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "stock";
  if (kind !== "stock" && kind !== "issues") return error("kind must be stock or issues", 400);
  const companyId = q.get("companyId") || undefined;
  const storeId = q.get("storeId") || undefined;
  const itemId = q.get("itemId") || undefined;
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "stock") {
    rows = stockRegister({ companyId, storeId, itemId }).map(stockCsvRow);
    columns = [...STOCK_CSV_COLUMNS];
    name = "stock-register";
  } else {
    rows = listIssues({ companyId, storeId, itemId }).map(issueCsvRow);
    columns = [...ISSUE_CSV_COLUMNS];
    name = "inventory-issues";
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
