import { getDb } from "@/lib/db";
import { requireRoles, json } from "@/lib/api";
import { employeeHoldings } from "@/lib/inventory";

// Employee holdings — spec §12: per employee, Issued − Returned.
// HR can view holdings (spec §3); Admin and Chief Admin too. Finance
// has no holdings access (holdings are an HR/Admin view).
const ROLES = ["HR", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const holdings = await employeeHoldings({
    employeeId: q.get("employeeId") || undefined,
    itemId: q.get("itemId") || undefined,
  });
  const employees = await getDb()
    .prepare("SELECT id, employee_code, full_name FROM employees WHERE status != 'EXIT' ORDER BY employee_code")
    .all() as { id: string; employee_code: string; full_name: string }[];
  return json({
    holdings,
    totals: {
      rows: holdings.length,
      employees: new Set(holdings.map((h) => h.employee_id)).size,
      held: holdings.reduce((s, h) => s + h.held, 0),
    },
    employees,
  });
}
