import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEmployee } from "@/lib/hr";
import { isValidDate } from "@/lib/payroll";

// Worker advances & deductions — spec §7.4 / §6.2. Finance-controlled
// only (HR records attendance, never money; Admin has no payroll access).
// Advances are recovered from a later payroll run; deductions are other
// deductions applied to the run of their month. Both carry type, reason,
// amount, date and reference, and appear on the salary slip.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

const ADVANCE_SELECT = `
  a.*, e.full_name AS employee_name, e.employee_code AS employee_code
  FROM employee_advances a LEFT JOIN employees e ON e.id = a.employee_id
`;
const DEDUCTION_SELECT = `
  d.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  t.label AS deduction_type_label
  FROM employee_deductions d
  LEFT JOIN employees e ON e.id = d.employee_id
  LEFT JOIN master_list_values t ON t.id = d.deduction_type_id
`;

function validDeductionType(id: string): boolean {
  const row = getDb()
    .prepare("SELECT id FROM master_list_values WHERE id = ? AND type = 'DEDUCTION_TYPE' AND is_active = 1")
    .get(id) as { id: string } | undefined;
  return !!row;
}

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const kind = q.get("kind") || "";
  const employeeId = q.get("employeeId") || "";
  const where = employeeId ? "WHERE a.employee_id = ?" : "";
  const whereD = employeeId ? "WHERE d.employee_id = ?" : "";
  const params: string[] = employeeId ? [employeeId] : [];
  const advances = kind === "deduction" ? [] : (getDb().prepare(`SELECT ${ADVANCE_SELECT} ${where} ORDER BY a.advance_date DESC`).all(...params) as unknown as Record<string, unknown>[]);
  const deductions = kind === "advance" ? [] : (getDb().prepare(`SELECT ${DEDUCTION_SELECT} ${whereD} ORDER BY d.deduction_date DESC`).all(...params) as unknown as Record<string, unknown>[]);
  const deductionTypes = getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'DEDUCTION_TYPE' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  return json({ advances, deductions, deductionTypes });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const kind = String(body.kind || "");
  if (!["advance", "deduction"].includes(kind)) return error("kind must be advance or deduction", 400);
  const employee = body.employeeId ? getEmployee(body.employeeId) : undefined;
  if (!employee) return error("Employee is required", 400);
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const reason = String(body.reason || "").trim() || null;
  const reference = String(body.reference || "").trim() || null;
  const now = nowIso();
  const id = cuid();
  if (kind === "advance") {
    getDb()
      .prepare(
        `INSERT INTO employee_advances (id, employee_id, advance_date, amount, reason, reference, recovered_amount, status, recovered_in_run_id, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'OPEN', NULL, ?, ?, ?)`
      )
      .run(id, employee.id, date, amount, reason, reference, auth.user.id, now, now);
    writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeAdvance", recordId: id, summary: `Recorded advance of SAR ${amount} for ${employee.employee_code}${reason ? ` (${reason})` : ""}`, newValue: { amount, date, reason, reference } });
    const row = getDb().prepare(`SELECT ${ADVANCE_SELECT} WHERE a.id = ?`).get(id);
    return json({ advance: row }, 201);
  }
  if (body.deductionTypeId && !validDeductionType(body.deductionTypeId)) {
    return error("Deduction type must be an active deduction type", 400);
  }
  getDb()
    .prepare(
      `INSERT INTO employee_deductions (id, employee_id, deduction_type_id, deduction_date, amount, reason, reference, applied_in_run_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .run(id, employee.id, body.deductionTypeId || null, date, amount, reason, reference, auth.user.id, now, now);
  writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeDeduction", recordId: id, summary: `Recorded deduction of SAR ${amount} for ${employee.employee_code}${reason ? ` (${reason})` : ""}`, newValue: { amount, date, reason, reference } });
  const row = getDb().prepare(`SELECT ${DEDUCTION_SELECT} WHERE d.id = ?`).get(id);
  return json({ deduction: row }, 201);
}
