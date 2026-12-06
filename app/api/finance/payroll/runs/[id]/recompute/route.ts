import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { computeRun, getPayrollLines, monthLabel } from "@/lib/payroll";

// Recompute a run's lines from current attendance / salaries / advances /
// deductions — spec §6. Idempotent: computeRun first releases this run's
// advance recoveries and deduction applications, so nothing is recovered
// or applied twice.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const run = await getDb().prepare("SELECT r.*, c.name AS company_name FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id WHERE r.id = ?").get(id) as
    | { id: string; company_name: string | null; month: number; year: number }
    | undefined;
  if (!run) return error("Payroll run not found", 404);
  const lines = await computeRun(id);
  await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "PayrollRun", recordId: id, summary: `Recomputed payroll run for ${run.company_name}, ${monthLabel(`${run.year}-${String(run.month).padStart(2, "0")}`)} (${lines.length} employees)`, newValue: { month: run.month, year: run.year } });
  return json({ run, lines });
}
