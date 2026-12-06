import { requireRoles, json } from "@/lib/api";
import { importGroupsPublic } from "@/lib/import";

// Import entity groups — Chief Admin only (spec §18/§20: import tools
// are an Administration capability; other roles get 403 even on reads).
export async function GET() {
  const auth = await requireRoles(["CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  return json({ groups: importGroupsPublic() });
}
