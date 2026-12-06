import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";

// Approvals export — spec §15 (Chunk 8: the Chunk 0 register had no
// export). Any signed-in role, matching the register's read. Columns
// are defined here (like the audit export). ?status= filters to one
// decision state. Old/new values are kept as stored (JSON scalars or
// one-field objects), so the trail stays auditable in the export.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const status = q.get("status") || "";
  const where = status ? "WHERE a.status = ?" : "";
  const params: string[] = status ? [status] : [];
  const reqs = await getDb()
    .prepare(
      `SELECT a.*, ru.full_name AS requested_by_name, du.full_name AS decided_by_name
       FROM approval_requests a
       LEFT JOIN users ru ON ru.id = a.requested_by_id
       LEFT JOIN users du ON du.id = a.decided_by_id
       ${where} ORDER BY a.created_at DESC`
    )
    .all(...params) as Record<string, unknown>[];
  const columns = ["Record Type", "Record ID", "Field", "Old Value", "New Value", "Reason", "Status", "Requested By", "Decided By", "Decision Reason", "Created At"];
  const rows = reqs.map((r) => ({
    "Record Type": r.record_type,
    "Record ID": r.record_id,
    Field: r.field,
    "Old Value": r.old_value ?? "",
    "New Value": r.new_value ?? "",
    Reason: r.reason ?? "",
    Status: r.status,
    "Requested By": r.requested_by_name ?? r.requested_by_id ?? "",
    "Decided By": r.decided_by_name ?? r.decided_by_id ?? "",
    "Decision Reason": r.decision_reason ?? "",
    "Created At": r.created_at,
  }));
  const name = "approvals";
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
