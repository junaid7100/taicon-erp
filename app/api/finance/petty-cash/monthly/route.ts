import { requireRoles, json, error } from "@/lib/api";
import { isValidMonth } from "@/lib/payroll";
import { monthlyPettyCash } from "@/lib/finance";

// Monthly petty cash — live §10.2 pattern: allocations, allocated,
// spent, balance held, utilisation, daily movement.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const now = new Date();
  const month = q.get("month") || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const summary = await monthlyPettyCash(month, q.get("companyId") || undefined);
  return json({ summary });
}
