import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  getExpense, validateExpenseInput, checkPettyCashRoom, vatAmounts, masterValueLabel, round2,
  type ExpenseInput,
} from "@/lib/finance";

// One project expense — spec §7.2–§7.3. Edits are Finance-only and
// audited; a petty-cash expense that would exceed its allocation's
// remaining balance (excluding itself) is blocked, same as on create.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const expense = await getExpense(id);
  if (!expense || expense.is_g_and_a === 1) return error("Expense not found", 404);
  const attachments = await getDb()
    .prepare("SELECT id, original_name, mime_type, size_bytes, created_at FROM file_assets WHERE owner_type = 'Expense' AND owner_id = ? ORDER BY created_at DESC")
    .all(id) as Record<string, unknown>[];
  return json({ expense, attachments });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const expense = await getExpense(id);
  if (!expense || expense.is_g_and_a === 1) return error("Expense not found", 404);
  const body = await req.json().catch(() => ({}));
  // Merge the body over the stored row, then validate the merged expense
  // exactly like a create (same rules, same VAT math, same balance rule).
  const merged: ExpenseInput = {
    companyId: body.companyId ? String(body.companyId) : expense.company_id,
    projectId: body.projectId !== undefined ? (body.projectId ? String(body.projectId) : null) : expense.project_id,
    categoryId: body.categoryId ? String(body.categoryId) : expense.category_id,
    gaCategoryId: null,
    isGAndA: false,
    expenseDate: body.expenseDate ? String(body.expenseDate) : expense.expense_date,
    taxType: body.taxType ? (String(body.taxType).toUpperCase() === "VAT" ? "VAT" : "NON_VAT") : expense.tax_type,
    baseAmount: body.baseAmount !== undefined ? Number(body.baseAmount) : expense.base_amount,
    vatRate: body.vatRate !== undefined ? (body.vatRate === null || body.vatRate === "" ? null : Number(body.vatRate)) : expense.vat_rate,
    paymentMethodId: body.paymentMethodId ? String(body.paymentMethodId) : expense.payment_method_id,
    pettyCashAllocationId: body.pettyCashAllocationId !== undefined
      ? (body.pettyCashAllocationId ? String(body.pettyCashAllocationId) : null)
      : expense.petty_cash_allocation_id,
    party: body.party !== undefined ? String(body.party || "") : expense.party,
    invoiceNo: body.invoiceNo !== undefined ? String(body.invoiceNo || "") : expense.invoice_no,
    notes: body.notes !== undefined ? String(body.notes || "") : expense.notes,
    receiptFileId: body.receiptFileId !== undefined ? (body.receiptFileId || null) : expense.receipt_file_id,
  };
  const invalid = await validateExpenseInput(merged);
  if (invalid) return error(invalid, 400);
  const vat = vatAmounts(merged.taxType, merged.baseAmount, merged.vatRate ?? null);
  if (merged.pettyCashAllocationId) {
    const room = await checkPettyCashRoom(merged.pettyCashAllocationId, vat.totalAmount, id);
    if (room) return error(room, 400);
  }
  const db = getDb();
  await db.prepare(
    `UPDATE expenses SET company_id = ?, project_id = ?, category_id = ?, expense_date = ?, tax_type = ?,
       base_amount = ?, vat_rate = ?, vat_amount = ?, total_amount = ?, payment_method_id = ?,
       petty_cash_allocation_id = ?, party = ?, invoice_no = ?, notes = ?, receipt_file_id = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    merged.companyId, merged.projectId ?? null, merged.categoryId ?? null, merged.expenseDate, merged.taxType,
    round2(merged.baseAmount), vat.vatRate, vat.vatAmount, vat.totalAmount, merged.paymentMethodId,
    merged.pettyCashAllocationId ?? null, merged.party?.trim() || null, merged.invoiceNo?.trim() || null,
    merged.notes?.trim() || null, merged.receiptFileId ?? null, nowIso(), id
  );
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Expense", recordId: id,
    summary: `Updated expense of SAR ${expense.total_amount} (${expense.category_label}, ${await masterValueLabel(expense.payment_method_id) ?? ""})`,
    oldValue: { total: expense.total_amount, base: expense.base_amount, vat: expense.vat_amount, date: expense.expense_date },
    newValue: { total: vat.totalAmount, base: round2(merged.baseAmount), vat: vat.vatAmount, date: merged.expenseDate },
  });
  return json({ expense: await getExpense(id) });
}
