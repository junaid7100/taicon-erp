import { requireRoles, json, error } from "@/lib/api";
import { getImportRun, confirmImport, runPublic, listImportRowRefs } from "@/lib/import";

// Confirm: writes only the valid rows (re-validated first), each with
// its migration reference, audited with the real actor name.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getImportRun(id);
  if (!run) return error("Import run not found", 404);
  if (run.status === "COMPLETED") return error("This import is already completed — upload the file again to re-import it", 400);
  if (run.status !== "VALIDATED") return error("Validate this import first — the dry run must pass before anything is written", 400);
  try {
    const result = await confirmImport(run, auth.user);
    return json({ run: runPublic(result.run), imported: result.imported, failed: result.failed, duplicates: result.duplicates, rows: await listImportRowRefs(id) });
  } catch (e) {
    return error(String((e as Error).message || e), 400);
  }
}
