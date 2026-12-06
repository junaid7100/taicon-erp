import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { getEmployee } from "@/lib/hr";
import { getPayrollLine, getSalaryProfile, monthlyAttendanceTotals, monthLabel } from "@/lib/payroll";

// Salary slip — spec §6.3. Money components AND monthly attendance totals
// (Present, Absent, Overtime, Friday, Watchman) for one employee in one
// run, plus the advances recovered and deductions applied by this run, so
// Finance and management can trace every amount back to its source.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const employeeId = new URL(req.url).searchParams.get("employeeId") || "";
  const run = await getDb()
    .prepare("SELECT r.*, c.name AS company_name FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id WHERE r.id = ?")
    .get(id) as Record<string, unknown> | undefined;
  if (!run) return error("Payroll run not found", 404);
  const employee = employeeId ? await getEmployee(employeeId) : undefined;
  if (!employee) return error("employeeId is required", 400);
  const line = await getPayrollLine(id, employeeId);
  if (!line) return error("This employee has no salary line in this run", 404);
  const month = `${run.year}-${String(run.month as number).padStart(2, "0")}`;
  const baseSalary = (await getSalaryProfile(employeeId))?.base_salary ?? 0;
  const totals = await monthlyAttendanceTotals(employeeId, month, baseSalary);
  const advances = await getDb()
    .prepare("SELECT id, advance_date, amount, reason, reference FROM employee_advances WHERE employee_id = ? AND recovered_in_run_id = ?")
    .all(employeeId, id) as Record<string, unknown>[];
  const deductions = await getDb()
    .prepare(
      `SELECT d.id, d.deduction_date, d.amount, d.reason, d.reference, t.label AS deduction_type_label
       FROM employee_deductions d LEFT JOIN master_list_values t ON t.id = d.deduction_type_id
       WHERE d.employee_id = ? AND d.applied_in_run_id = ?`
    )
    .all(employeeId, id) as Record<string, unknown>[];
  return json({
    run: { ...run, monthLabel: monthLabel(month) },
    employee: { id: employee.id, employee_code: employee.employee_code, full_name: employee.full_name, occupation_label: employee.occupation_label, company_name: employee.company_name, project_name: employee.project_name },
    line,
    attendance: totals,
    advances,
    deductions,
  });
}
