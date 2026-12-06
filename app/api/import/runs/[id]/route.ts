import { requireRoles, json, error } from "@/lib/api";
import { getImportRun, runPublic, listImportRowRefs } from "@/lib/import";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getImportRun(id);
  if (!run) return error("Import run not found", 404);
  return json({ run: runPublic(run), rows: await listImportRowRefs(id) });
}
