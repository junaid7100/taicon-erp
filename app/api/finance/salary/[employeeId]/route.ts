import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEmployee, writeEmployeeHistory } from "@/lib/hr";
import { getSalaryProfile, setSalaryProfile, isValidDate } from "@/lib/payroll";

// Base salary — spec §6.2 / §3. Finance-controlled ONLY: HR cannot set or
// change it (403), Admin has no access at all. Every change writes a
// SALARY_CHANGE entry into employee_history (Chunk 1 table) and an audit
// entry, so the salary history is visible on the employee detail page.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ employeeId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { employeeId } = await params;
  const employee = await getEmployee(employeeId);
  if (!employee) return error("Employee not found", 404);
  return json({ employee: { id: employee.id, employee_code: employee.employee_code, full_name: employee.full_name }, profile: await getSalaryProfile(employeeId) ?? null });
}

export async function PUT(req: Request, { params }: { params: Promise<{ employeeId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { employeeId } = await params;
  const employee = await getEmployee(employeeId);
  if (!employee) return error("Employee not found", 404);
  const body = await req.json().catch(() => ({}));
  const baseSalary = Number(body.baseSalary);
  if (!Number.isFinite(baseSalary) || baseSalary < 0) return error("baseSalary must be a non-negative amount (SAR)", 400);
  const effectiveFrom = body.effectiveFrom ? String(body.effectiveFrom) : null;
  if (effectiveFrom && !isValidDate(effectiveFrom)) return error("effectiveFrom must be YYYY-MM-DD", 400);
  const old = await getSalaryProfile(employeeId);
  const profile = await setSalaryProfile(employeeId, baseSalary, effectiveFrom, auth.user.id);
  const oldSalary = old?.base_salary ?? null;
  await writeAudit({
    actor: auth.user,
    action: old ? "UPDATE" : "CREATE",
    recordType: "SalaryProfile",
    recordId: profile.id,
    summary: old
      ? `Changed base salary for ${employee.employee_code} from SAR ${oldSalary} to SAR ${baseSalary}`
      : `Set base salary for ${employee.employee_code} to SAR ${baseSalary}`,
    oldValue: old ? { baseSalary: oldSalary } : null,
    newValue: { baseSalary, effectiveFrom },
  });
  await writeEmployeeHistory({
    employeeId,
    eventType: "SALARY_CHANGE",
    summary: old
      ? `Base salary changed from SAR ${oldSalary} to SAR ${baseSalary}`
      : `Base salary set to SAR ${baseSalary}`,
    oldValue: old ? { baseSalary: oldSalary } : null,
    newValue: { baseSalary, effectiveFrom },
    actorId: auth.user.id,
  });
  return json({ profile });
}
