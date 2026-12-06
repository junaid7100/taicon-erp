import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { EMPLOYEE_SELECT, getEmployee, type EmployeeRow } from "@/lib/hr";
import { ATTENDANCE_SELECT, isValidDate, type AttendanceRow } from "@/lib/payroll";

// Daily attendance — spec §6.1. HR enters by project and date from foreman
// information. One record per employee per date per project; re-entering
// the same day updates, never duplicates. HR records the operational facts
// only — money amounts are Finance-entered (spec §6.2), so an HR request
// that carries a money field is rejected, not silently dropped.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;
const MONEY_FIELDS = ["overtimeAmount", "fridayAmount", "watchmanAmount"] as const;

async function findExisting(employeeId: string, date: string, projectId: string | null) {
  return await getDb()
    .prepare(
      "SELECT id FROM employee_attendance WHERE employee_id = ? AND work_date = ? AND COALESCE(project_id, '') = COALESCE(?, '')"
    )
    .get(employeeId, date, projectId) as { id: string } | undefined;
}

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const today = new Date().toISOString().slice(0, 10);
  const date = q.get("date") || today;
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const companyId = q.get("companyId") || "";
  const projectId = q.get("projectId") || "";
  const company = companyId
    ? (await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined)
    : (await getDb().prepare("SELECT id FROM companies ORDER BY name LIMIT 1").get() as { id: string } | undefined);
  if (!company) return json({ date, projectId: projectId || null, rows: [] });
  if (projectId) {
    const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, company.id) as { id: string } | undefined;
    if (!project) return error("Project must belong to the selected company", 400);
  }
  // Employees on this project, plus company-level employees (no project)
  // — either can be on site for the project that day.
  let sql = `SELECT ${EMPLOYEE_SELECT} WHERE e.company_id = ? AND e.status != 'EXIT'`;
  const params: string[] = [company.id];
  if (projectId) { sql += " AND (e.project_id = ? OR e.project_id IS NULL)"; params.push(projectId); }
  sql += " ORDER BY e.employee_code";
  const employees = await getDb().prepare(sql).all(...params) as unknown as EmployeeRow[];
  const rows = await Promise.all(employees.map(async (e) => {
    const att = await getDb()
      .prepare(`SELECT ${ATTENDANCE_SELECT} WHERE a.employee_id = ? AND a.work_date = ? AND COALESCE(a.project_id, '') = COALESCE(?, '')`)
      .get(e.id, date, projectId || null) as unknown as AttendanceRow | undefined;
    return { employee: e, attendance: att ?? null };
  }));
  return json({ date, companyId: company.id, projectId: projectId || null, rows });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  for (const f of MONEY_FIELDS) {
    if (body[f] !== undefined && body[f] !== null) {
      return error("Money amounts are entered by Finance, not at attendance time (spec §6.2)", 400);
    }
  }
  const employee = body.employeeId ? await getEmployee(body.employeeId) : undefined;
  if (!employee) return error("Employee is required", 400);
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const status = String(body.status || "");
  if (!["PRESENT", "ABSENT"].includes(status)) return error("status must be PRESENT or ABSENT", 400);
  const projectId = body.projectId || null;
  if (projectId) {
    const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, employee.company_id) as { id: string } | undefined;
    if (!project) return error("Project must belong to the employee's company", 400);
  }
  const overtimeHours = Number(body.overtimeHours ?? 0);
  if (!Number.isFinite(overtimeHours) || overtimeHours < 0) return error("overtimeHours must be 0 or more", 400);
  const flags = {
    fridayDuty: body.fridayDuty ? 1 : 0,
    watchmanDuty: body.watchmanDuty ? 1 : 0,
    watchmanDouble: body.watchmanDouble ? 1 : 0,
  };
  const comment = String(body.comment || "").trim() || null;
  const now = nowIso();
  const existing = await findExisting(employee.id, date, projectId);
  if (existing) {
    await getDb()
      .prepare(
        `UPDATE employee_attendance SET status = ?, overtime_hours = ?, friday_duty = ?, watchman_duty = ?,
         watchman_double = ?, comment = ?, entered_by_id = ?, updated_at = ? WHERE id = ?`
      )
      .run(status, overtimeHours, flags.fridayDuty, flags.watchmanDuty, flags.watchmanDouble, comment, auth.user.id, now, existing.id);
    await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "EmployeeAttendance", recordId: existing.id, summary: `Updated attendance for ${employee.employee_code} on ${date} (${status})`, newValue: { status, overtimeHours, ...flags } });
    const row = await getDb().prepare(`SELECT ${ATTENDANCE_SELECT} WHERE a.id = ?`).get(existing.id) as unknown as AttendanceRow;
    return json({ attendance: row, updated: true });
  }
  const id = cuid();
  await getDb()
    .prepare(
      `INSERT INTO employee_attendance (id, employee_id, project_id, work_date, status, overtime_hours,
         friday_duty, watchman_duty, watchman_double, comment, entered_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, employee.id, projectId, date, status, overtimeHours, flags.fridayDuty, flags.watchmanDuty, flags.watchmanDouble, comment, auth.user.id, now, now);
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeAttendance", recordId: id, summary: `Recorded attendance for ${employee.employee_code} on ${date} (${status})`, newValue: { status, overtimeHours, ...flags } });
  const row = await getDb().prepare(`SELECT ${ATTENDANCE_SELECT} WHERE a.id = ?`).get(id) as unknown as AttendanceRow;
  return json({ attendance: row, updated: false }, 201);
}
