import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import type { ExpiryState } from "@/lib/expiry";
import {
  listCompanyDocuments, companyDocumentCsvRow, COMPANY_DOCUMENT_CSV_COLUMNS,
} from "@/lib/company-documents";

// Company-documents export — spec §15 (Chunk 8: the Chunk 7 register had
// no export). Admin / Chief Admin / Finance (read), matching the
// register's read roles. Lazy import: pdfkit / exceljs break Next's
// page-data collection when loaded at module scope.
const ROLES = ["ADMIN", "CHIEF_ADMIN", "FINANCE"] as const;
const EXPIRY_STATES: ExpiryState[] = ["Normal", "Expiring Soon", "Urgent", "Expires Today", "Expired"];

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const companyId = q.get("companyId") || undefined;
  const stateParam = q.get("state") || "";
  if (stateParam && !EXPIRY_STATES.includes(stateParam as ExpiryState)) {
    return error("state must be Normal, Expiring Soon, Urgent, Expires Today or Expired", 400);
  }
  const { documents } = await listCompanyDocuments({ companyId, state: (stateParam || undefined) as ExpiryState | undefined, includeInactive: q.get("includeInactive") === "1" });
  const rows = documents.map(companyDocumentCsvRow);
  const columns = [...COMPANY_DOCUMENT_CSV_COLUMNS];
  const name = "company-documents";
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
