import { requireRoles, json, error } from "@/lib/api";
import { consolidatedPnl, isValidDate, type LedgerFilters } from "@/lib/ledger";

// Consolidated P&L (spec §14.3): a management roll-up of TAICON + BTIC
// + Island — never a merger of the legal entities. Each company's
// result is its own; the total is the sum of the company results.
// BTIC and Island have no data yet and appear as zero rows.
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
  return json(await consolidatedPnl(filters));
}
