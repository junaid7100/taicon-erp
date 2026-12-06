import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { getPayrollLines, monthLabel } from "@/lib/payroll";

// One payroll run with its computed lines — spec §6.2–§6.3.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getDb()
    .prepare("SELECT r.*, c.name AS company_name FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id WHERE r.id = ?")
    .get(id) as Record<string, unknown> | undefined;
  if (!run) return error("Payroll run not found", 404);
  const lines = await getPayrollLines(id);
  return json({
    run: { ...run, monthLabel: monthLabel(`${run.year}-${String(run.month as number).padStart(2, "0")}`) },
    lines,
    totals: {
      employees: lines.length,
      totalBase: lines.reduce((s, l) => s + l.base_salary, 0),
      totalNet: lines.reduce((s, l) => s + l.net_salary, 0),
    },
  });
}
