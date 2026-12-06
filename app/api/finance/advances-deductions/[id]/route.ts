import { getDb, nowIso, cuid } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { isValidDate } from "@/lib/payroll";
import { allocationBalance, round2 } from "@/lib/finance";

// One advance or deduction — spec §7.4. An applied record (advance
// recovered by a run, deduction applied to a run) can no longer be edited:
// the payroll line that consumed it must stay traceable. Unapplied records
// may be corrected by Finance.
// Chunk 3 (spec §7.1): an unrecovered advance's petty-cash link may also
// be set, changed or removed here; the balance is re-checked excluding
// the advance itself, so an edit can never push an allocation negative.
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

async function find(id: string) {
  const advance = await getDb().prepare(`SELECT ${ADVANCE_SELECT} WHERE a.id = ?`).get(id) as Record<string, unknown> | undefined;
  if (advance) return { kind: "advance" as const, row: advance };
  const deduction = await getDb().prepare(`SELECT ${DEDUCTION_SELECT} WHERE d.id = ?`).get(id) as Record<string, unknown> | undefined;
  if (deduction) return { kind: "deduction" as const, row: deduction };
  return null;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const found = await find(id);
  if (!found) return error("Record not found", 404);
  return json(found.kind === "advance" ? { advance: found.row } : { deduction: found.row });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const found = await find(id);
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
      const ok = await getDb().prepare("SELECT id FROM master_list_values WHERE id = ? AND type = 'DEDUCTION_TYPE' AND is_active = 1").get(body.deductionTypeId) as { id: string } | undefined;
      if (!ok) return error("Deduction type must be an active deduction type", 400);
    }
    changes.deduction_type_id = body.deductionTypeId || null;
  }
  if (Object.keys(changes).length === 0 && body.pettyCashAllocationId === undefined) return error("Nothing to update", 400);
  // Petty-cash link (advances only, Chunk 3, spec §7.1): work out the
  // effective link and amount after this edit, then re-check the balance
  // excluding this advance, so an edit can never push an allocation
  // negative. A recovered advance never reaches here (blocked above).
  let linkChange: string | null | undefined;
  if (kind === "advance" && body.pettyCashAllocationId !== undefined) {
    linkChange = body.pettyCashAllocationId ? String(body.pettyCashAllocationId) : null;
    if (linkChange) {
      const alloc = await getDb().prepare("SELECT id FROM petty_cash_allocations WHERE id = ?").get(linkChange) as { id: string } | undefined;
      if (!alloc) return error("Petty-cash allocation not found", 400);
      const effectiveAmount = changes.amount !== undefined ? Number(changes.amount) : Number(row.amount);
      const balance = await allocationBalance(linkChange, { advanceId: id });
      if (round2(effectiveAmount) > balance.remaining) {
        return error(`This advance (SAR ${round2(effectiveAmount).toLocaleString("en-US")}) exceeds the remaining petty-cash balance of SAR ${balance.remaining.toLocaleString("en-US")}`, 400);
      }
    }
  } else if (kind === "advance" && changes.amount !== undefined && row.petty_cash_allocation_id) {
    // Amount changed on an advance already paid from petty cash.
    const balance = await allocationBalance(String(row.petty_cash_allocation_id), { advanceId: id });
    if (round2(Number(changes.amount)) > balance.remaining) {
      return error(`This advance (SAR ${round2(Number(changes.amount)).toLocaleString("en-US")}) exceeds the remaining petty-cash balance of SAR ${balance.remaining.toLocaleString("en-US")}`, 400);
    }
  }
  const table = kind === "advance" ? "employee_advances" : "employee_deductions";
  if (Object.keys(changes).length > 0) {
    const cols = Object.keys(changes);
    await getDb()
      .prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
      .run(...(Object.values(changes) as (string | number | null)[]), nowIso(), id);
  }
  if (linkChange !== undefined) {
    await getDb().prepare("DELETE FROM petty_cash_advance_links WHERE advance_id = ?").run(id);
    if (linkChange) {
      await getDb()
        .prepare("INSERT INTO petty_cash_advance_links (id, allocation_id, advance_id, created_at) VALUES (?, ?, ?, ?)")
        .run(cuid(), linkChange, id, nowIso());
    }
  }
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: kind === "advance" ? "EmployeeAdvance" : "EmployeeDeduction", recordId: id,
    summary: `Updated ${kind} of SAR ${row.amount} for ${row.employee_code}`,
    oldValue: { amount: row.amount, reason: row.reason, reference: row.reference, pettyCashAllocationId: row.petty_cash_allocation_id ?? null },
    newValue: { ...changes, ...(linkChange !== undefined ? { pettyCashAllocationId: linkChange } : {}) },
  });
  return json((await find(id))!.kind === "advance" ? { advance: (await find(id))!.row } : { deduction: (await find(id))!.row });
}
