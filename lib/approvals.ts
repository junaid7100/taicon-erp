// Applying approved change requests — Chunk 7 (spec §17, Chunk 0
// approvals skeleton + Chunk 1 deferral). When Chief Admin approves a
// change request, the new value is applied to the underlying record in
// the same step (POST /api/approvals/[id]/decide calls applyApprovedChange
// BEFORE marking the request decided). The approval row always keeps old
// + new values, requester, approver and timestamps; reports used the
// ORIGINAL value until approval.
//
// ALLOWLIST — only these record types can be applied. Anything else
// fails LOUDLY (an Error with a clear message): the decide route returns
// 400 and the request stays PENDING, so Chief Admin can reject it
// instead. Nothing is ever applied silently or partially:
//   Expense         — the editable money/text fields (VAT/total are
//                     recomputed from the new value, and the petty-cash
//                     balance is re-checked, exactly like a direct edit)
//   Employee        — the 21 editable fields from the Chunk 1 PATCH
//                     route (history entries written the same way)
//   MasterListValue — label / code / isActive / weight / description
//   SalaryProfile   — baseSalary (Finance-owned; writes the
//                     SALARY_CHANGE history entry like a direct set)
// NOT in the allowlist (deferred, not half-built): payroll runs/lines,
// claims, progress entries, equipment rates, vendor payments, inventory
// transactions, budgets, manual entries, company documents. Those are
// dated transactions or have their own correction flows (a wrong claim
// is corrected with a new claim; a wrong payroll is recomputed), so
// applying a single-field change to them would be unsafe.
import { getDb, nowIso, type SessionUser } from "./db";
import { writeAudit } from "./audit";
import {
  getExpense, validateExpenseInput, checkPettyCashRoom, vatAmounts, masterValueLabel, round2,
  type ExpenseInput,
} from "./finance";
import { getEmployee, writeEmployeeHistory, EMPLOYEE_STATUSES } from "./hr";
import { setSalaryProfile, getSalaryProfile, isValidDate } from "./payroll";

export const APPROVAL_APPLY_ALLOWLIST: Record<string, string[]> = {
  Expense: [
    "baseAmount", "vatRate", "taxType", "party", "invoiceNo", "notes",
    "categoryId", "gaCategoryId", "paymentMethodId", "expenseDate", "projectId",
  ],
  Employee: [
    "fullName", "arabicName", "fatherName", "dateOfBirth", "nationality",
    "companyId", "projectId", "occupationId", "status", "joiningDate",
    "iqamaNumber", "passportNumber", "borderNumber", "visaNumber",
    "insuranceNumber", "bankName", "accountNumber", "iban",
    "saudiContact", "homeContact", "email",
  ],
  MasterListValue: ["label", "code", "isActive", "weight", "description"],
  SalaryProfile: ["baseSalary"],
};

export interface ApprovalRequestRow {
  id: string;
  record_type: string;
  record_id: string;
  field: string | null;
  old_value: string | null;
  new_value: string | null;
  reason: string;
}

/** The field to apply and the new value, from the request row. The
 *  value may be stored as a bare JSON scalar (4500) or as a one-field
 *  object ({baseAmount: 5400}); both are accepted. */
function fieldAndValue(row: ApprovalRequestRow): { field: string; newValue: unknown; oldValue: unknown } {
  const parsedNew = row.new_value ? JSON.parse(row.new_value) : undefined;
  const parsedOld = row.old_value ? JSON.parse(row.old_value) : undefined;
  let field = row.field;
  if (!field && parsedNew && typeof parsedNew === "object" && !Array.isArray(parsedNew)) {
    const keys = Object.keys(parsedNew);
    if (keys.length === 1) field = keys[0];
  }
  if (!field) throw new Error("This approval request has no field to apply — it cannot be applied, only rejected");
  const newValue = parsedNew && typeof parsedNew === "object" && !Array.isArray(parsedNew) && field in parsedNew
    ? parsedNew[field]
    : parsedNew;
  const oldValue = parsedOld && typeof parsedOld === "object" && !Array.isArray(parsedOld) && field in parsedOld
    ? parsedOld[field]
    : parsedOld;
  return { field, newValue, oldValue };
}

/** Apply an APPROVED change request to its underlying record. Throws an
 *  Error with a clear message when the type is not in the allowlist, the
 *  field is not allowed for the type, the record no longer exists, or
 *  the new value fails the same validation a direct edit would face.
 *  The caller (decide route) must only mark the request APPROVED after
 *  this returns without throwing. */
export async function applyApprovedChange(row: ApprovalRequestRow, actor: SessionUser): Promise<{ summary: string }> {
  const allowed = APPROVAL_APPLY_ALLOWLIST[row.record_type];
  if (!allowed) {
    throw new Error(
      `Cannot apply an approved change for record type "${row.record_type}" — it is not in the approval-apply allowlist (supported: ${Object.keys(APPROVAL_APPLY_ALLOWLIST).join(", ")}). Reject this request instead.`
    );
  }
  const { field, newValue } = fieldAndValue(row);
  if (!allowed.includes(field)) {
    throw new Error(
      `Cannot apply field "${field}" to a ${row.record_type} — allowed fields are: ${allowed.join(", ")}. Reject this request instead.`
    );
  }
  if (row.record_type === "Expense") return await applyExpenseChange(row, field, newValue, actor);
  if (row.record_type === "Employee") return await applyEmployeeChange(row, field, newValue, actor);
  if (row.record_type === "MasterListValue") return await applyMasterValueChange(row, field, newValue, actor);
  return await applySalaryChange(row, field, newValue, actor);
}

// --- Expense (spec §17 example: SAR 4,500 corrected to SAR 5,400) ---
async function applyExpenseChange(row: ApprovalRequestRow, field: string, newValue: unknown, actor: SessionUser): Promise<{ summary: string }> {
  const expense = await getExpense(row.record_id);
  if (!expense) throw new Error(`Expense ${row.record_id} no longer exists — the approved change cannot be applied`);
  const isGAndA = expense.is_g_and_a === 1;
  const merged: ExpenseInput = {
    companyId: expense.company_id,
    projectId: expense.project_id,
    categoryId: expense.category_id,
    gaCategoryId: expense.ga_category_id,
    isGAndA,
    expenseDate: expense.expense_date,
    taxType: expense.tax_type,
    baseAmount: expense.base_amount,
    vatRate: expense.vat_rate,
    paymentMethodId: expense.payment_method_id,
    pettyCashAllocationId: expense.petty_cash_allocation_id,
    party: expense.party,
    invoiceNo: expense.invoice_no,
    notes: expense.notes,
    receiptFileId: expense.receipt_file_id,
  };
  switch (field) {
    case "baseAmount": merged.baseAmount = Number(newValue); break;
    case "vatRate": merged.vatRate = newValue === null || newValue === "" ? null : Number(newValue); break;
    case "taxType": merged.taxType = String(newValue).toUpperCase() === "VAT" ? "VAT" : "NON_VAT"; break;
    case "party": merged.party = newValue ? String(newValue) : null; break;
    case "invoiceNo": merged.invoiceNo = newValue ? String(newValue) : null; break;
    case "notes": merged.notes = newValue ? String(newValue) : null; break;
    case "categoryId": merged.categoryId = newValue ? String(newValue) : null; break;
    case "gaCategoryId": merged.gaCategoryId = newValue ? String(newValue) : null; break;
    case "paymentMethodId": merged.paymentMethodId = String(newValue); break;
    case "expenseDate": merged.expenseDate = String(newValue); break;
    case "projectId": merged.projectId = newValue ? String(newValue) : null; break;
    default: throw new Error(`Cannot apply field "${field}" to an Expense`);
  }
  const invalid = await validateExpenseInput(merged);
  if (invalid) throw new Error(`The approved value cannot be applied: ${invalid}`);
  const vat = vatAmounts(merged.taxType, merged.baseAmount, merged.vatRate ?? null);
  if (merged.pettyCashAllocationId) {
    const room = await checkPettyCashRoom(merged.pettyCashAllocationId, vat.totalAmount, expense.id);
    if (room) throw new Error(`The approved value cannot be applied: ${room}`);
  }
  const db = getDb();
  await db.prepare(
    `UPDATE expenses SET project_id = ?, category_id = ?, ga_category_id = ?, expense_date = ?, tax_type = ?,
       base_amount = ?, vat_rate = ?, vat_amount = ?, total_amount = ?, payment_method_id = ?,
       petty_cash_allocation_id = ?, party = ?, invoice_no = ?, notes = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    merged.projectId ?? null, isGAndA ? null : merged.categoryId ?? null, isGAndA ? merged.gaCategoryId ?? null : null,
    merged.expenseDate, merged.taxType, round2(merged.baseAmount), vat.vatRate, vat.vatAmount, vat.totalAmount,
    merged.paymentMethodId, merged.pettyCashAllocationId ?? null,
    merged.party?.trim() || null, merged.invoiceNo?.trim() || null, merged.notes?.trim() || null,
    nowIso(), expense.id
  );
  const after = (await getExpense(expense.id))!;
  await writeAudit({
    actor, action: "UPDATE", recordType: "Expense", recordId: expense.id,
    summary: `Applied approved change to expense (${field}): ${await masterValueLabel(expense.payment_method_id) ?? ""} total SAR ${expense.total_amount} → SAR ${after.total_amount}`,
    oldValue: { field, total: expense.total_amount, base: expense.base_amount, vat: expense.vat_amount },
    newValue: { field, total: after.total_amount, base: after.base_amount, vat: after.vat_amount },
  });
  return { summary: `Expense ${field} applied — total is now SAR ${after.total_amount}` };
}

// --- Employee (same 21 editable fields and history rules as PATCH) ---
const EMPLOYEE_COLUMN: Record<string, string> = {
  fullName: "full_name", arabicName: "arabic_name", fatherName: "father_name",
  dateOfBirth: "date_of_birth", nationality: "nationality", companyId: "company_id",
  projectId: "project_id", occupationId: "occupation_id", status: "status",
  joiningDate: "joining_date", iqamaNumber: "iqama_number",
  passportNumber: "passport_number", borderNumber: "border_number",
  visaNumber: "visa_number", insuranceNumber: "insurance_number",
  bankName: "bank_name", accountNumber: "account_number", iban: "iban",
  saudiContact: "saudi_contact", homeContact: "home_contact", email: "email",
};

async function applyEmployeeChange(row: ApprovalRequestRow, field: string, newValue: unknown, actor: SessionUser): Promise<{ summary: string }> {
  const before = await getEmployee(row.record_id);
  if (!before) throw new Error(`Employee ${row.record_id} no longer exists — the approved change cannot be applied`);
  const value = typeof newValue === "string" ? newValue.trim() || null : (newValue as string | number | null);
  if (field === "status" && !EMPLOYEE_STATUSES.includes(value as (typeof EMPLOYEE_STATUSES)[number])) {
    throw new Error(`The approved value cannot be applied: unknown status "${String(value)}"`);
  }
  if (field === "occupationId" && value) {
    const occ = await getDb().prepare("SELECT id FROM master_list_values WHERE id = ? AND type = 'OCCUPATION' AND is_active = 1").get(String(value)) as { id: string } | undefined;
    if (!occ) throw new Error("The approved value cannot be applied: occupation must be an active occupation");
  }
  const companyId = field === "companyId" ? String(value) : before.company_id;
  const projectId = field === "projectId" ? (value as string | null) : before.project_id;
  if (field === "companyId" && value) {
    const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(String(value)) as { id: string } | undefined;
    if (!company) throw new Error("The approved value cannot be applied: company not found");
  }
  if (projectId) {
    const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!project) throw new Error("The approved value cannot be applied: project must belong to the employee's company");
  }
  if (field === "dateOfBirth" || field === "joiningDate") {
    if (value && !isValidDate(String(value))) throw new Error(`The approved value cannot be applied: ${field} must be YYYY-MM-DD`);
  }
  const column = EMPLOYEE_COLUMN[field];
  const oldStored = before[column as keyof typeof before];
  if (String(oldStored ?? "") === String(value ?? "")) {
    return { summary: `Employee ${field} is already "${String(value ?? "")}" — nothing changed` };
  }
  await getDb()
    .prepare(`UPDATE employees SET ${column} = ?, updated_at = ? WHERE id = ?`)
    .run(value as string | number | null, nowIso(), before.id);
  const after = (await getEmployee(before.id))!;
  await writeAudit({
    actor, action: "UPDATE", recordType: "Employee", recordId: before.id,
    summary: `Applied approved change to employee ${before.employee_code} "${before.full_name}" (${field})`,
    oldValue: { [field]: oldStored ?? null },
    newValue: { [field]: value ?? null },
  });
  if (field === "status") {
    await writeEmployeeHistory({ employeeId: before.id, eventType: "STATUS_CHANGE", summary: `Status changed ${before.status} → ${value} (approved change)`, oldValue: before.status, newValue: value, actorId: actor.id });
  }
  if (field === "companyId" || field === "projectId") {
    await writeEmployeeHistory({ employeeId: before.id, eventType: "TRANSFER", summary: `Placement changed to ${after.company_name}${after.project_name ? ` / ${after.project_name}` : " (company level)"} — approved change, record kept, allocation history only`, oldValue: { company: before.company_name, project: before.project_name }, newValue: { company: after.company_name, project: after.project_name }, actorId: actor.id });
  }
  if (field !== "status" && field !== "companyId" && field !== "projectId") {
    await writeEmployeeHistory({ employeeId: before.id, eventType: "EDIT", summary: `Record edited (${field}) — approved change`, oldValue: { [field]: oldStored ?? null }, newValue: { [field]: value ?? null }, actorId: actor.id });
  }
  return { summary: `Employee ${field} applied` };
}

// --- Master data value (rename / deactivate / reactivate / code / weight) ---
async function applyMasterValueChange(row: ApprovalRequestRow, field: string, newValue: unknown, actor: SessionUser): Promise<{ summary: string }> {
  const db = getDb();
  const old = await db.prepare("SELECT * FROM master_list_values WHERE id = ?").get(row.record_id) as Record<string, unknown> | undefined;
  if (!old) throw new Error(`Master data value ${row.record_id} no longer exists — the approved change cannot be applied`);
  const next: { label: string; code: string | null; is_active: number; weight: number | null; description: string | null } = {
    label: String(old.label),
    code: (old.code as string | null) ?? null,
    is_active: Number(old.is_active),
    weight: (old.weight as number | null) ?? null,
    description: (old.description as string | null) ?? null,
  };
  if (field === "label") {
    next.label = String(newValue ?? "").trim();
    if (!next.label) throw new Error("The approved value cannot be applied: label cannot be empty");
  } else if (field === "code") next.code = newValue ? String(newValue) : null;
  else if (field === "isActive") next.is_active = newValue === true || newValue === 1 || newValue === "1" ? 1 : 0;
  else if (field === "weight") next.weight = newValue === null || newValue === "" ? null : Number(newValue);
  else if (field === "description") next.description = newValue ? String(newValue) : null;
  try {
    await db.prepare("UPDATE master_list_values SET label=?, code=?, is_active=?, weight=?, description=?, updated_at=? WHERE id=?").run(
      next.label, next.code, next.is_active, next.weight, next.description, nowIso(), row.record_id
    );
  } catch {
    throw new Error("The approved value cannot be applied: that label already exists in this list");
  }
  const action = Number(old.is_active) === 1 && next.is_active === 0 ? "DEACTIVATE" : Number(old.is_active) === 0 && next.is_active === 1 ? "REACTIVATE" : "UPDATE";
  await writeAudit({
    actor, action, recordType: "MasterListValue", recordId: row.record_id,
    summary: `Applied approved change to ${old.type} value "${old.label}"${next.label !== old.label ? ` → "${next.label}"` : ""}`,
    oldValue: old, newValue: next,
  });
  return { summary: `Master data value ${field} applied` };
}

// --- Salary profile (base salary — record_id is the employee id, or the profile id) ---
async function applySalaryChange(row: ApprovalRequestRow, field: string, newValue: unknown, actor: SessionUser): Promise<{ summary: string }> {
  if (field !== "baseSalary") throw new Error(`Cannot apply field "${field}" to a SalaryProfile`);
  const amount = Number(newValue);
  if (!Number.isFinite(amount) || amount < 0) throw new Error("The approved value cannot be applied: base salary must be 0 or more");
  const db = getDb();
  let employeeId = row.record_id;
  let profile = await getSalaryProfile(employeeId);
  if (!profile) {
    const byProfileId = await db.prepare("SELECT employee_id FROM salary_profiles WHERE id = ?").get(row.record_id) as { employee_id: string } | undefined;
    if (byProfileId) { employeeId = byProfileId.employee_id; profile = await getSalaryProfile(employeeId); }
  }
  const employee = await db.prepare("SELECT id, employee_code, full_name FROM employees WHERE id = ?").get(employeeId) as
    | { id: string; employee_code: string; full_name: string }
    | undefined;
  if (!employee) throw new Error(`No employee or salary profile matches ${row.record_id} — the approved change cannot be applied`);
  const oldAmount = profile?.base_salary ?? null;
  await setSalaryProfile(employee.id, amount, profile ? null : "2026-01-01", actor.id);
  await writeAudit({
    actor, action: oldAmount === null ? "CREATE" : "UPDATE", recordType: "SalaryProfile", recordId: employee.id,
    summary: `Applied approved change: base salary for ${employee.employee_code} "${employee.full_name}" ${oldAmount === null ? "set to" : `changed SAR ${oldAmount} →`} SAR ${amount}`,
    oldValue: { baseSalary: oldAmount },
    newValue: { baseSalary: amount },
  });
  await writeEmployeeHistory({
    employeeId: employee.id, eventType: "SALARY_CHANGE",
    summary: `Base salary ${oldAmount === null ? "set to" : `changed SAR ${oldAmount} →`} SAR ${amount} (approved change)`,
    oldValue: { baseSalary: oldAmount }, newValue: { baseSalary: amount }, actorId: actor.id,
  });
  return { summary: `Base salary for ${employee.employee_code} is now SAR ${amount}` };
}
