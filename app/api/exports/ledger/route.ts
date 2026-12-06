import { requireRoles, error } from "@/lib/api";
import {
  listMoneyEvents, projectPnl, companyPnl, consolidatedPnl,
  LEDGER_CSV_COLUMNS, ledgerCsvRow,
  PROJECT_PNL_CSV_COLUMNS, projectPnlCsvRow,
  COMPANY_PNL_CSV_COLUMNS, companyPnlCsvRow,
  CONSOLIDATED_CSV_COLUMNS, consolidatedCsvRow,
  isValidDate, type LedgerFilters,
} from "@/lib/ledger";
import type { ExportFormat } from "@/lib/exports";

// Ledger + P&L export (spec §15): CSV, Excel and PDF, reusing the
// Chunk 0 export helpers (lazy import — pdfkit/exceljs must stay server
// externals). kind=ledger (the money-in/out statement, same filters as
// the ledger page), project-pnl, company-pnl or consolidated.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const kind = q.get("kind") || "ledger";
  if (!["ledger", "project-pnl", "company-pnl", "consolidated"].includes(kind)) {
    return error("kind must be ledger, project-pnl, company-pnl or consolidated", 400);
  }
  const from = q.get("from") || undefined;
  const to = q.get("to") || undefined;
  if (from && !isValidDate(from)) return error("from must be YYYY-MM-DD", 400);
  if (to && !isValidDate(to)) return error("to must be YYYY-MM-DD", 400);
  const direction = q.get("direction");
  if (direction && direction !== "IN" && direction !== "OUT") return error("direction must be IN or OUT", 400);
  const filters: LedgerFilters = {};
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  if (direction) filters.direction = direction as "IN" | "OUT";
  if (q.get("categoryId")) filters.categoryId = q.get("categoryId")!;
  if (q.get("category")) filters.category = q.get("category")!;
  if (q.get("party")) filters.party = q.get("party")!;
  if (q.get("equipmentId")) filters.equipmentId = q.get("equipmentId")!;
  if (q.get("structureId")) filters.structureId = q.get("structureId")!;
  if (q.get("paymentMethodId")) filters.paymentMethodId = q.get("paymentMethodId")!;
  if (q.get("enteredById")) filters.enteredById = q.get("enteredById")!;

  let columns: readonly string[];
  let data: Record<string, unknown>[];
  let title: string;
  let base: string;
  let sheet: string;
  if (kind === "project-pnl") {
    const pnl = await projectPnl(filters);
    columns = [...PROJECT_PNL_CSV_COLUMNS];
    data = pnl.projects.map(projectPnlCsvRow);
    title = "TAICON ERP — Project P&L";
    base = "project-pnl";
    sheet = "Project P&L";
  } else if (kind === "company-pnl") {
    const pnl = await companyPnl(filters);
    columns = [...COMPANY_PNL_CSV_COLUMNS];
    data = pnl.companies.map(companyPnlCsvRow);
    title = "TAICON ERP — Company P&L";
    base = "company-pnl";
    sheet = "Company P&L";
  } else if (kind === "consolidated") {
    const pnl = await consolidatedPnl(filters);
    columns = [...CONSOLIDATED_CSV_COLUMNS];
    data = pnl.companies.map(consolidatedCsvRow);
    title = "TAICON ERP — Consolidated P&L";
    base = "consolidated-pnl";
    sheet = "Consolidated";
  } else {
    columns = [...LEDGER_CSV_COLUMNS];
    data = (await listMoneyEvents(filters)).map(ledgerCsvRow);
    title = "TAICON ERP — Money in / out";
    base = "ledger";
    sheet = "Ledger";
  }
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  const ext = format === "xlsx" ? "xlsx" : format;
  let body: Buffer | string;
  if (format === "csv") body = toCSV(data, [...columns]);
  else if (format === "xlsx") body = await toExcel(data, [...columns], sheet);
  else body = await toPDF(title, data, [...columns]);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="${base}.${ext}"`,
    },
  });
}
