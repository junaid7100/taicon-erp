import { getDb, nowIso } from "@/lib/db";
import { requireAuth, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getAttendance, isValidDate } from "@/lib/payroll";

// One attendance record — spec §6.1/§6.2. The role boundary is enforced
// per field group, not per route: HR owns the operational facts (status,
// overtime hours, duty flags, comment); Finance owns the money amounts
// (overtime / Friday / watchman amounts). Chief Admin may edit both.
// A request mixing groups the caller's role may not touch is rejected.
const OPERATIONAL_FIELDS = ["status", "overtimeHours", "fridayDuty", "watchmanDuty", "watchmanDouble", "comment", "workDate", "projectId"] as const;
const MONEY_FIELDS = ["overtimeAmount", "fridayAmount", "watchmanAmount"] as const;

function parseMoney(v: unknown): number | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return n;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getAttendance(id);
  if (!row) return error("Attendance record not found", 404);
  return json({ attendance: row });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getAttendance(id);
  if (!row) return error("Attendance record not found", 404);
  const body = await req.json().catch(() => ({}));
  const wantsOperational = OPERATIONAL_FIELDS.some((f) => body[f] !== undefined);
  const wantsMoney = MONEY_FIELDS.some((f) => body[f] !== undefined);
  if (!wantsOperational && !wantsMoney) return error("Nothing to update", 400);
  const role = auth.user.role;
  if (wantsOperational && role !== "HR" && role !== "CHIEF_ADMIN") {
    return error("Attendance facts are entered by HR (spec §6.2)", 403);
  }
  if (wantsMoney && role !== "FINANCE" && role !== "CHIEF_ADMIN") {
    return error("Duty amounts are entered by Finance (spec §6.2)", 403);
  }
  const changes: Record<string, unknown> = {};
  if (body.status !== undefined) {
    if (!["PRESENT", "ABSENT"].includes(String(body.status))) return error("status must be PRESENT or ABSENT", 400);
    changes.status = String(body.status);
  }
  if (body.overtimeHours !== undefined) {
    const n = Number(body.overtimeHours);
    if (!Number.isFinite(n) || n < 0) return error("overtimeHours must be 0 or more", 400);
    changes.overtime_hours = n;
  }
  if (body.fridayDuty !== undefined) changes.friday_duty = body.fridayDuty ? 1 : 0;
  if (body.watchmanDuty !== undefined) changes.watchman_duty = body.watchmanDuty ? 1 : 0;
  if (body.watchmanDouble !== undefined) changes.watchman_double = body.watchmanDouble ? 1 : 0;
  if (body.comment !== undefined) changes.comment = String(body.comment || "").trim() || null;
  if (body.workDate !== undefined) {
    if (!isValidDate(String(body.workDate))) return error("workDate must be YYYY-MM-DD", 400);
    changes.work_date = String(body.workDate);
  }
  if (body.projectId !== undefined) {
    const projectId = body.projectId || null;
    if (projectId) {
      const emp = await getDb().prepare("SELECT company_id FROM employees WHERE id = ?").get(row.employee_id) as { company_id: string } | undefined;
      const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, emp?.company_id ?? null) as { id: string } | undefined;
      if (!project) return error("Project must belong to the employee's company", 400);
    }
    changes.project_id = projectId;
  }
  for (const f of MONEY_FIELDS) {
    if (body[f] === undefined) continue;
    const n = parseMoney(body[f]);
    if (n === undefined) return error(`${f} must be a non-negative amount or empty`, 400);
    changes[f.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = n;
  }
  if (Object.keys(changes).length === 0) return error("Nothing to update", 400);
  const cols = Object.keys(changes);
  await getDb()
    .prepare(`UPDATE employee_attendance SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "EmployeeAttendance", recordId: id,
    summary: `Updated attendance for ${row.employee_code} on ${row.work_date}`,
    oldValue: { status: row.status, overtimeHours: row.overtime_hours, overtimeAmount: row.overtime_amount, fridayAmount: row.friday_amount, watchmanAmount: row.watchman_amount },
    newValue: changes,
  });
  return json({ attendance: await getAttendance(id) });
}
