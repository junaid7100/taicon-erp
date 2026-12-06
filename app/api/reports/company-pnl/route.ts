import { requireRoles, json, error } from "@/lib/api";
import { companyPnl, isValidDate, type LedgerFilters } from "@/lib/ledger";

// Company P&L (spec §14.2): Sum of that company's Project P&L −
// Company G&A. Built from the same ledger view as the ledger page.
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
  return json(await companyPnl(filters));
}
