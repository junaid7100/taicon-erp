import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import {
  getImportGroup, getImportRun, runSheetRows, runSheets, suggestMapping,
  validateRows,
} from "@/lib/import";

// Dry run: per-row errors, duplicates and unmapped values. Nothing is
// written to any business table here — the validation is stored on the
// run so the confirm step can re-validate the same mapping.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getImportRun(id);
  if (!run) return error("Import run not found", 404);
  if (run.status === "COMPLETED") return error("This import is already completed — upload the file again to re-import it", 400);
  const group = getImportGroup(run.entity);
  if (!group || !group.supported) return error("This entity group is not importable", 400);
  const body = await req.json().catch(() => ({}));
  const sheet = body.sheet ? String(body.sheet) : run.sheet;
  if (sheet && !runSheets(run).includes(sheet)) return error(`Sheet "${sheet}" is not in this file`, 400);
  const mappingIn = (body.mapping || {}) as Record<string, string | null>;
  const { headers, rows } = sheet && sheet !== run.sheet
    ? (() => {
        const parsed = JSON.parse(run.parsed_json || "{}") as { data?: Record<string, { headers: string[]; rows: Record<string, string>[] }> };
        return parsed.data?.[sheet] || { headers: [], rows: [] };
      })()
    : runSheetRows(run);
  const mapping: Record<string, string | null> = {};
  for (const f of group.fields) {
    const given = mappingIn[f.key];
    mapping[f.key] = given !== undefined ? given : suggestMapping(headers, group)[f.key];
    if (mapping[f.key] && !headers.includes(mapping[f.key] as string)) {
      return error(`Mapping for "${f.header}" points at a column that is not in the sheet: "${mapping[f.key]}"`, 400);
    }
  }
  const validation = await validateRows(group, rows, mapping);
  const summary = {
    total: validation.total, ok: validation.ok, failed: validation.failed, duplicates: validation.duplicates,
    unmappedValues: validation.unmappedValues, fileTotals: validation.fileTotals,
    rows: validation.rows.map((r) => ({ rowNo: r.rowNo, errors: r.errors, duplicate: r.duplicate, duplicateMessage: r.duplicateMessage, unmapped: r.unmapped, naturalKey: r.naturalKey, amount: r.amount, month: r.month })),
    preview: validation.preview,
  };
  await getDb().prepare("UPDATE import_runs SET sheet = ?, headers_json = ?, rows_total = ?, mapping_json = ?, validation_json = ?, status = 'VALIDATED', updated_at = ? WHERE id = ?")
    .run(sheet || run.sheet, JSON.stringify(headers), rows.length, JSON.stringify(mapping), JSON.stringify(summary), nowIso(), id);
  return json({ run: await getImportRun(id) ? { id, status: "VALIDATED" } : null, validation: summary, suggestedMapping: mapping });
}
