import { requireRoles, json, error } from "@/lib/api";
import { monthlyLedger, isValidMonth } from "@/lib/ledger";

// Monthly money in / out view (live monthly pattern): the month's events,
// the summary cards, and the per-day money-in / money-out breakdown.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const filters: { companyId?: string; projectId?: string } = {};
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  return json(await monthlyLedger(month, filters));
}
