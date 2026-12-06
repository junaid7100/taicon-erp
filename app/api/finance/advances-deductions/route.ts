import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEmployee } from "@/lib/hr";
import { isValidDate } from "@/lib/payroll";
import { allocationBalance, round2 } from "@/lib/finance";

// Worker advances & deductions — spec §7.4 / §6.2. Finance-controlled
// only (HR records attendance, never money; Admin has no payroll access).
// Advances are recovered from a later payroll run; deductions are other
// deductions applied to the run of their month. Both carry type, reason,
// amount, date and reference, and appear on the salary slip.
// Chunk 3 addition (spec §7.1): an advance may be paid out of a petty-cash
// allocation (optional pettyCashAllocationId). The advance then reduces
// that allocation's balance (lib/finance.ts allocationBalance) and is
// blocked when it would take the balance below zero — the link lives in
// petty_cash_advance_links, the advance itself stays in this table.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

const ADVANCE_SELECT = `
  a.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  l.allocation_id AS petty_cash_allocation_id, pc.foreman_name AS petty_cash_foreman
  FROM employee_advances a LEFT JOIN employees e ON e.id = a.employee_id
  LEFT JOIN petty_cash_advance_links l ON l.advance_id = a.id
  LEFT JOIN petty_cash_allocations pc ON pc.id = l.allocation_id
`;
const DEDUCTION_SELECT = `
  d.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  t.label AS deduction_type_label
  FROM employee_deductions d
  LEFT JOIN employees e ON e.id = d.employee_id
  LEFT JOIN master_list_values t ON t.id = d.deduction_type_id
`;

async function validDeductionType(id: string): Promise<boolean> {
  const row = await getDb()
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
  const advances = kind === "deduction" ? [] : (await getDb().prepare(`SELECT ${ADVANCE_SELECT} ${where} ORDER BY a.advance_date DESC`).all(...params) as unknown as Record<string, unknown>[]);
  const deductions = kind === "advance" ? [] : (await getDb().prepare(`SELECT ${DEDUCTION_SELECT} ${whereD} ORDER BY d.deduction_date DESC`).all(...params) as unknown as Record<string, unknown>[]);
  const deductionTypes = await getDb()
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
  const employee = body.employeeId ? await getEmployee(body.employeeId) : undefined;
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
    // Optional petty-cash link (Chunk 3, spec §7.1): the advance is paid
    // out of the allocation, so it must fit the remaining balance.
    const pettyCashAllocationId = body.pettyCashAllocationId ? String(body.pettyCashAllocationId) : null;
    if (pettyCashAllocationId) {
      const alloc = await getDb().prepare("SELECT id FROM petty_cash_allocations WHERE id = ?").get(pettyCashAllocationId) as { id: string } | undefined;
      if (!alloc) return error("Petty-cash allocation not found", 400);
      const balance = await allocationBalance(pettyCashAllocationId);
      if (round2(amount) > balance.remaining) {
        return error(`This advance (SAR ${round2(amount).toLocaleString("en-US")}) exceeds the remaining petty-cash balance of SAR ${balance.remaining.toLocaleString("en-US")}`, 400);
      }
    }
    await getDb()
      .prepare(
        `INSERT INTO employee_advances (id, employee_id, advance_date, amount, reason, reference, recovered_amount, status, recovered_in_run_id, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'OPEN', NULL, ?, ?, ?)`
      )
      .run(id, employee.id, date, amount, reason, reference, auth.user.id, now, now);
    if (pettyCashAllocationId) {
      await getDb()
        .prepare("INSERT INTO petty_cash_advance_links (id, allocation_id, advance_id, created_at) VALUES (?, ?, ?, ?)")
        .run(cuid(), pettyCashAllocationId, id, now);
    }
    await writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeAdvance", recordId: id, summary: `Recorded advance of SAR ${amount} for ${employee.employee_code}${pettyCashAllocationId ? " (paid from petty cash)" : ""}${reason ? ` (${reason})` : ""}`, newValue: { amount, date, reason, reference, pettyCashAllocationId } });
    const row = await getDb().prepare(`SELECT ${ADVANCE_SELECT} WHERE a.id = ?`).get(id);
    return json({ advance: row }, 201);
  }
  if (body.deductionTypeId && !await validDeductionType(body.deductionTypeId)) {
    return error("Deduction type must be an active deduction type", 400);
  }
  await getDb()
    .prepare(
      `INSERT INTO employee_deductions (id, employee_id, deduction_type_id, deduction_date, amount, reason, reference, applied_in_run_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .run(id, employee.id, body.deductionTypeId || null, date, amount, reason, reference, auth.user.id, now, now);
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeDeduction", recordId: id, summary: `Recorded deduction of SAR ${amount} for ${employee.employee_code}${reason ? ` (${reason})` : ""}`, newValue: { amount, date, reason, reference } });
  const row = await getDb().prepare(`SELECT ${DEDUCTION_SELECT} WHERE d.id = ?`).get(id);
  return json({ deduction: row }, 201);
}
