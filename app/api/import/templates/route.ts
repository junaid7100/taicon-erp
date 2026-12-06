import { requireRoles, json } from "@/lib/api";
import { IMPORT_GROUP_ORDER } from "@/lib/import";

export async function GET() {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  return json({
    templates: IMPORT_GROUP_ORDER.filter((g) => g.supported).map((g) => ({
      id: g.id, label: g.label, columns: g.fields.map((f) => f.header),
    })),
  });
}
