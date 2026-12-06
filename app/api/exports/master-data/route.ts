import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import type { ExportFormat } from "@/lib/exports";

// Master-data export — spec §15 (Chunk 8: the Chunk 0 register had no
// export). Any signed-in role, matching the register's read. Columns
// are defined here (like the audit export) because Master Data has no
// CSV-column helper of its own. ?type= filters to one list;
// ?includeInactive=1 keeps deactivated values in the export.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const format = (q.get("format") || "csv") as ExportFormat;
  if (!["csv", "xlsx", "pdf"].includes(format)) return error("format must be csv, xlsx or pdf", 400);
  const type = q.get("type") || "";
  const includeInactive = q.get("includeInactive") === "1";
  const where = [
    ...(type ? ["type = ?"] : []),
    ...(includeInactive ? [] : ["is_active = 1"]),
  ];
  const params: string[] = type ? [type] : [];
  const values = await getDb()
    .prepare(
      `SELECT type, label, code, sort_order, weight, description, is_active
       FROM master_list_values ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY type, sort_order, label`
    )
    .all(...params) as Record<string, unknown>[];
  const columns = ["List", "Label", "Code", "Sort Order", "Weight", "Description", "Active"];
  const rows = values.map((v) => ({
    List: v.type,
    Label: v.label,
    Code: v.code ?? "",
    "Sort Order": v.sort_order,
    Weight: v.weight ?? "",
    Description: v.description ?? "",
    Active: v.is_active === 1 ? "Yes" : "No",
  }));
  const name = "master-data";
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
