import { requireRoles, json, error } from "@/lib/api";
import {
  IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, parseSpreadsheet, getImportGroup,
  createImportRun, listImportRuns, runPublic,
} from "@/lib/import";

// Import runs — Chief Admin only. POST uploads a spreadsheet (CSV/XLSX,
// max 5 MB / 2,000 rows) and creates a DRAFT run; nothing is written to
// any business table by the upload itself.
export async function GET() {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  return json({ runs: (await listImportRuns()).map(runPublic) });
}

export async function POST(req: Request) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  let form: FormData;
  try { form = await req.formData(); } catch { return error("Upload must be a multipart form with a file", 400); }
  const file = form.get("file");
  const entity = String(form.get("entity") || "");
  const sheetParam = form.get("sheet") ? String(form.get("sheet")) : null;
  if (!file || typeof file === "string") return error("A file is required (field name \"file\")", 400);
  const group = getImportGroup(entity);
  if (!group) return error(`Unknown entity group "${entity}"`, 400);
  if (!group.supported) return error(`${group.label} is not importable: ${group.stubReason}`, 400);
  if (file.size > IMPORT_MAX_FILE_BYTES) return error("File is too large — the import limit is 5 MB", 400);
  if (!/\.(csv|xlsx|xls)$/i.test(file.name)) return error("File must be CSV (.csv) or Excel (.xlsx)", 400);
  let parsed;
  try {
    parsed = await parseSpreadsheet(Buffer.from(await file.arrayBuffer()), file.name);
  } catch (e) {
    return error(`Could not read the spreadsheet: ${String((e as Error).message || e)}`, 400);
  }
  const sheet = sheetParam && parsed.sheets.includes(sheetParam) ? sheetParam : parsed.sheets[0];
  if (!sheet) return error("The spreadsheet has no sheets", 400);
  const data = parsed.data[sheet];
  if (!data || data.headers.length === 0) return error("The sheet has no header row", 400);
  if (data.rows.length === 0) return error("The sheet has no data rows", 400);
  if (data.rows.length > IMPORT_MAX_ROWS) return error(`The sheet has ${data.rows.length} rows — the import limit is ${IMPORT_MAX_ROWS} rows per file`, 400);
  const run = await createImportRun({
    fileName: file.name, entity, sheet, headers: data.headers, rows: data.rows,
    sheets: parsed.sheets, sheetsData: parsed.data, createdById: auth.user.id,
  });
  return json({ run: runPublic(run), sheets: parsed.sheets }, 201);
}
