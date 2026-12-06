import { requireRoles, json, error } from "@/lib/api";
import { projectPnl, isValidDate, type LedgerFilters } from "@/lib/ledger";

// Project P&L (spec §14.1): Project Profit/Loss = Project Revenue −
// Project Costs. Built from the same ledger view as the ledger page, so
// the two can never disagree. G&A is reported separately and never
// enters a project row.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const from = q.get("from") || undefined;
  const to = q.get("to") || undefined;
  if (from && !isValidDate(from)) return error("from must be YYYY-MM-DD", 400);
  if (to && !isValidDate(to)) return error("to must be YYYY-MM-DD", 400);
  if (from && to && from > to) return error("from must not be after to", 400);
  const filters: LedgerFilters = {};
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  return json(await projectPnl(filters));
}
