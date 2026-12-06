import { requireRoles, json, error } from "@/lib/api";
import { monthlyClaims, isValidMonth } from "@/lib/structures";

// Monthly claims — spec §13. Reads: Admin / Finance / Chief Admin.
export async function GET(req: Request) {
  const auth = await requireRoles(["FINANCE", "ADMIN", "CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  return json(await monthlyClaims(month, {
    companyId: q.get("companyId") || undefined,
    structureId: q.get("structureId") || undefined,
  }));
}
