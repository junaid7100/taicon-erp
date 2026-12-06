import { requireRoles, json, error } from "@/lib/api";
import { getImportRun, runPublic } from "@/lib/import";

// Reconciliation report for a completed import: file month totals vs
// imported month totals, vendor payable/paid, petty-cash remaining.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getImportRun(id);
  if (!run) return error("Import run not found", 404);
  if (run.status !== "COMPLETED" || !run.reconciliation_json) {
    return error("This import has not completed yet — confirm it first, then read the reconciliation report", 400);
  }
  return json({ run: runPublic(run), reconciliation: JSON.parse(run.reconciliation_json) });
}
