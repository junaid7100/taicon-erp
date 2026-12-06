import { getDb } from "@/lib/db";
import { requireAuth, json, error } from "@/lib/api";
import { getSalaryProfile, isValidMonth, monthlyAttendanceTotals } from "@/lib/payroll";

// Monthly attendance view — spec §6. Per employee per month: Present days,
// Absent days, attendance rate, OT hours, Friday duties, Watchman duties.
// Same month-picker pattern as the expiry timeline (?month=YYYY-MM).
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const now = new Date();
  const month = q.get("month") || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const companyId = q.get("companyId") || "";
  const projectId = q.get("projectId") || "";
  const company = companyId
    ? (await getDb().prepare("SELECT id, name FROM companies WHERE id = ?").get(companyId) as { id: string; name: string } | undefined)
    : (await getDb().prepare("SELECT id, name FROM companies ORDER BY name LIMIT 1").get() as { id: string; name: string } | undefined);
  if (!company) return json({ month, totals: [] });
  let sql = "SELECT id FROM employees WHERE company_id = ?";
  const params: string[] = [company.id];
  if (projectId) { sql += " AND (project_id = ? OR project_id IS NULL)"; params.push(projectId); }
  sql += " ORDER BY employee_code";
  const employees = await getDb().prepare(sql).all(...params) as { id: string }[];
  const totals = await Promise.all(employees.map(async (e) => {
    const baseSalary = (await getSalaryProfile(e.id))?.base_salary ?? 0;
    return await monthlyAttendanceTotals(e.id, month, baseSalary);
  }));
  return json({ month, companyId: company.id, companyName: company.name, projectId: projectId || null, totals });
}
