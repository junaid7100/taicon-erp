import { requireRoles, error } from "@/lib/api";
import { getImportGroup, templateCsv } from "@/lib/import";

export async function GET(_req: Request, { params }: { params: Promise<{ group: string }> }) {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { group } = await params;
  const def = getImportGroup(group);
  if (!def) return error(`Unknown import group "${group}"`, 404);
  if (!def.supported) return error(`${def.label} is not importable: ${def.stubReason}`, 400);
  return new Response(templateCsv(def), {
    status: 200,
    headers: {
      "Content-Type": "text/csv",
      "Content-Disposition": `attachment; filename="import-template-${def.id}.csv"`,
    },
  });
}
