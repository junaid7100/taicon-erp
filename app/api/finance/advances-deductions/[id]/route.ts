import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { isValidDate } from "@/lib/payroll";

// One advance or deduction — spec §7.4. An applied record (advance
// recovered by a run, deduction applied to a run) can no longer be edited:
// the payroll line that consumed it must stay traceable. Unapplied records
// may be corrected by Finance.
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

function find(id: string) {
  const advance = getDb().prepare(`SELECT ${ADVANCE_SELECT} WHERE a.id = ?`).get(id) as Record<string, unknown> | undefined;
  if (advance) return { kind: "advance" as const, row: advance };
  const deduction = getDb().prepare(`SELECT ${DEDUCTION_SELECT} WHERE d.id = ?`).get(id) as Record<string, unknown> | undefined;
  if (deduction) return { kind: "deduction" as const, row: deduction };
  return null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const found = find(id);
  if (!found) return error("Record not found", 404);
  return json(found.kind === "advance" ? { advance: found.row } : { deduction: found.row });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const found = find(id);
  if (!found) return error("Record not found", 404);
  const { kind, row } = found;
  const applied = kind === "advance" ? row.recovered_in_run_id : row.applied_in_run_id;
  if (applied) return error("This record has already been applied to a payroll run and cannot be edited", 400);
  const body = await req.json().catch(() => ({}));
  const changes: Record<string, unknown> = {};
  if (body.date !== undefined) {
    if (!isValidDate(String(body.date))) return error("date must be YYYY-MM-DD", 400);
    changes[kind === "advance" ? "advance_date" : "deduction_date"] = String(body.date);
  }
  if (body.amount !== undefined) {
    const n = Number(body.amount);
    if (!Number.isFinite(n) || n <= 0) return error("amount must be more than 0", 400);
    changes.amount = n;
  }
  if (body.reason !== undefined) changes.reason = String(body.reason || "").trim() || null;
  if (body.reference !== undefined) changes.reference = String(body.reference || "").trim() || null;
  if (kind === "deduction" && body.deductionTypeId !== undefined) {
    if (body.deductionTypeId) {
      const ok = getDb().prepare("SELECT id FROM master_list_values WHERE id = ? AND type = 'DEDUCTION_TYPE' AND is_active = 1").get(body.deductionTypeId) as { id: string } | undefined;
      if (!ok) return error("Deduction type must be an active deduction type", 400);
    }
    changes.deduction_type_id = body.deductionTypeId || null;
  }
  if (Object.keys(changes).length === 0) return error("Nothing to update", 400);
  const table = kind === "advance" ? "employee_advances" : "employee_deductions";
  const cols = Object.keys(changes);
  getDb()
    .prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), nowIso(), id);
  writeAudit({
    actor: auth.user, action: "UPDATE", recordType: kind === "advance" ? "EmployeeAdvance" : "EmployeeDeduction", recordId: id,
    summary: `Updated ${kind} of SAR ${row.amount} for ${row.employee_code}`,
    oldValue: { amount: row.amount, reason: row.reason, reference: row.reference },
    newValue: changes,
  });
  return json(find(id)!.kind === "advance" ? { advance: find(id)!.row } : { deduction: find(id)!.row });
}
