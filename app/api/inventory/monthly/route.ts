import { requireRoles, json, error } from "@/lib/api";
import { monthlyInventory, isValidMonth } from "@/lib/inventory";

// Monthly inventory view — receipts / issues / returns / adjustments for
// one month, with a per-day breakdown. Reads: any signed-in role.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const summary = await monthlyInventory(month, {
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
  });
  return json({ summary });
}
