import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import { formatRiyadh } from "@/lib/dates";
import type { ExportFormat } from "@/lib/exports";

// Working export endpoint (Chunk 0 proof of wiring): the audit trail as
// CSV / Excel / PDF. Later chunks reuse lib/exports for their registers.
// The export helpers are imported lazily: pdfkit/exceljs break Next's
// page-data collection when loaded at module scope.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const format = (new URL(req.url).searchParams.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const { toCSV, toExcel, toPDF, exportContentType } = await import("@/lib/exports");
  const rows = await getDb().prepare("SELECT created_at, actor_name, actor_username, action, record_type, record_id, summary FROM audit_events ORDER BY created_at DESC LIMIT 1000").all() as Record<string, unknown>[];
  const columns = ["Date (+03)", "Actor", "Username", "Action", "Record type", "Record ID", "Summary"];
  const data = rows.map((r) => ({
    "Date (+03)": formatRiyadh(String(r.created_at)),
    Actor: r.actor_name,
    Username: r.actor_username,
    Action: r.action,
    "Record type": r.record_type,
    "Record ID": r.record_id,
    Summary: r.summary,
  }));
  const ext = format === "xlsx" ? "xlsx" : format;
  let body: Buffer | string;
  if (format === "csv") body = toCSV(data, columns);
  else if (format === "xlsx") body = await toExcel(data, columns, "Audit trail");
  else body = await toPDF("TAICON ERP — Audit trail", data, columns);
  return new Response(body as BodyInit, {
    headers: {
      "Content-Type": exportContentType(format),
      "Content-Disposition": `attachment; filename="audit-trail.${ext}"`,
    },
  });
}
