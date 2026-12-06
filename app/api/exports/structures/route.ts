import { NextResponse } from "next/server";
import { requireRoles, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";
import {
  listStructures, structureWithProgress, listClaims, listProgressEntries,
  structureCsvRow, claimCsvRow, progressCsvRow,
  STRUCTURE_CSV_COLUMNS, CLAIM_CSV_COLUMNS, PROGRESS_CSV_COLUMNS,
} from "@/lib/structures";

// Structures + claims + progress exports — spec §15: CSV / Excel / PDF,
// reusing the Chunk 0 export helpers. Chunk 8 adds kind=progress (the
// progress register had no export). Admin / Finance / Chief Admin (HR
// has no structures access). Lazy import: pdfkit / exceljs break Next's
// page-data collection when loaded at module scope (same as the payroll,
// equipment and inventory exports).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = q.get("format") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "structures";
  if (kind !== "structures" && kind !== "claims" && kind !== "progress") return error("kind must be structures, claims or progress", 400);
  const companyId = q.get("companyId") || undefined;
  const structureId = q.get("structureId") || undefined;
  let rows: Record<string, unknown>[];
  let columns: string[];
  let name: string;
  if (kind === "structures") {
    rows = (await Promise.all((await listStructures({ companyId })).map(structureWithProgress))).map(structureCsvRow);
    columns = [...STRUCTURE_CSV_COLUMNS];
    name = "structures";
  } else if (kind === "claims") {
    rows = (await listClaims({ companyId, structureId })).map(claimCsvRow);
    columns = [...CLAIM_CSV_COLUMNS];
    name = "structure-claims";
  } else {
    const month = q.get("month") || undefined;
    rows = await Promise.all((await listProgressEntries({ companyId, structureId, month })).map(progressCsvRow));
    columns = [...PROGRESS_CSV_COLUMNS];
    name = "structure-progress";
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
