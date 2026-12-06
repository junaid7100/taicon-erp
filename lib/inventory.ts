// Inventory helpers (Chunk 5, spec §12).
// One shared module used by every inventory API route and the inventory
// export, so stock-balance, re-issue-interval and holdings math live in
// exactly one place — no route re-implements them.
//
// Stock balance (spec §12): Balance = Received − Issued + Returned (Good)
// + Adjustments. A Damaged return does NOT restock — it stays visible but
// is not available for re-issue. The balance is always COMPUTED from the
// transactions, never stored, so it can never drift. The stockable unit is
// an item + one variant (spec §1: variants are master data / transaction
// attributes, not fixed size columns).
//
// Low stock: a store/item/variant row is low when its balance is at or
// below the item's min. stock.
//
// Receipts (spec §12): a purchase becomes an EXPENSE immediately while
// the physical receipt also increases stock (spec example: SAR 5,000 PPE
// purchase = SAR 5,000 expense + stock increase). A receipt therefore
// stores its purchase cost and creates (or links to) one Chunk 3 expense
// row (insertExpense in lib/finance.ts); the receipt keeps the expense id
// in expense_id. One purchase = one expense row = one stock increase.
// Chunk 7 must count the purchase once as a project cost (from expenses)
// and once as stock (from here) — never twice (see the Chunk 7 contract
// in chunks/05-inventory.md).
//
// Issues (spec §12): issuing before the item's re-issue interval (e.g.
// uniform 4 months, boots 6 months) triggers an early-issue prompt; the
// issue can still proceed with approval, and the early issue can be linked
// to a payroll deduction (Chunk 2 employee_deductions, type
// "Early Uniform / PPE Issue"). The interval is checked per item (any
// variant of the same item) against the employee's most recent prior issue
// of that item.
//
// Holdings: per employee, Issued − Returned (Good returns reduce holdings;
// Damaged returns also reduce holdings — the item left the employee — but
// do not restock).
//
// Adjustments (spec §12 / live UI): API-only, mandatory reason, full audit
// entry. Quantity is signed (+ adds stock, − removes stock), never 0.
//
// Balance guards (Chunk 5 decision, same computed-balance + hard-block
// pattern as petty cash in Chunk 3 and vendor payments in Chunk 4): an
// issue is blocked when it exceeds the available stock at that store for
// that item/variant, and a return is blocked when it exceeds the
// employee's holdings of that item/variant — both with a 400 naming the
// available amount. The spec does not state these blocks; they keep stock
// and holdings from ever going negative.
import { getDb, cuid, nowIso } from "./db";
import { round2, isValidDate, isValidMonth, monthRange, monthLabel } from "./payroll";
import { insertExpense, validMasterValue, masterValueLabel, type ExpenseRow, type TaxType } from "./finance";

export { round2, isValidDate, isValidMonth, monthRange, monthLabel };
export { validMasterValue } from "./finance";

// ---------------------------------------------------------------------------
// Items + variants
// ---------------------------------------------------------------------------

export interface InventoryItemRow {
  id: string;
  company_id: string;
  company_name: string | null;
  name: string;
  category_id: string;
  category_label: string | null;
  unit_id: string;
  unit_label: string | null;
  description: string | null;
  min_stock: number;
  reissue_interval_days: number | null;
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const ITEM_SELECT = `
  i.*, c.name AS company_name, cat.label AS category_label, u.label AS unit_label
  FROM inventory_items i
  LEFT JOIN companies c ON c.id = i.company_id
  LEFT JOIN master_list_values cat ON cat.id = i.category_id
  LEFT JOIN master_list_values u ON u.id = i.unit_id
`;

export async function getItem(id: string): Promise<InventoryItemRow | undefined> {
  return await getDb().prepare(`SELECT ${ITEM_SELECT} WHERE i.id = ?`).get(id) as unknown as InventoryItemRow | undefined;
}

export async function listItems(filters: { companyId?: string; categoryId?: string; includeInactive?: boolean } = {}): Promise<InventoryItemRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("i.company_id = ?"); params.push(filters.companyId); }
  if (filters.categoryId) { where.push("i.category_id = ?"); params.push(filters.categoryId); }
  if (!filters.includeInactive) where.push("i.is_active = 1");
  const sql = `SELECT ${ITEM_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY i.name`;
  return await db.prepare(sql).all(...params) as unknown as InventoryItemRow[];
}

export interface ItemVariantRow {
  id: string;
  item_id: string;
  label: string;
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export async function getVariant(id: string): Promise<ItemVariantRow | undefined> {
  return await getDb().prepare("SELECT * FROM item_variants WHERE id = ?").get(id) as unknown as ItemVariantRow | undefined;
}

export async function listVariants(itemId: string, includeInactive = false): Promise<ItemVariantRow[]> {
  const db = getDb();
  const sql = includeInactive
    ? "SELECT * FROM item_variants WHERE item_id = ? ORDER BY label"
    : "SELECT * FROM item_variants WHERE item_id = ? AND is_active = 1 ORDER BY label";
  return await db.prepare(sql).all(itemId) as unknown as ItemVariantRow[];
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

export interface InventoryStoreRow {
  id: string;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  name: string;
  location: string | null;
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const STORE_SELECT = `
  s.*, c.name AS company_name, p.name AS project_name
  FROM inventory_stores s
  LEFT JOIN companies c ON c.id = s.company_id
  LEFT JOIN projects p ON p.id = s.project_id
`;

export async function getStore(id: string): Promise<InventoryStoreRow | undefined> {
  return await getDb().prepare(`SELECT ${STORE_SELECT} WHERE s.id = ?`).get(id) as unknown as InventoryStoreRow | undefined;
}

export async function listStores(filters: { companyId?: string; projectId?: string; includeInactive?: boolean } = {}): Promise<InventoryStoreRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.projectId) { where.push("s.project_id = ?"); params.push(filters.projectId); }
  if (!filters.includeInactive) where.push("s.is_active = 1");
  const sql = `SELECT ${STORE_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.name`;
  return await db.prepare(sql).all(...params) as unknown as InventoryStoreRow[];
}

// ---------------------------------------------------------------------------
// Stock balance — Received − Issued + Returned (Good) + Adjustments
// ---------------------------------------------------------------------------

export interface StockBalance {
  received: number;
  issued: number;
  returnedGood: number;
  returnedDamaged: number; // visible, but never restocked
  adjustments: number;
  balance: number;
}

/** The balance of one stockable unit (store + item + variant) — null
 *  variant means the item with no variant. */
export async function stockBalance(storeId: string, itemId: string, variantId: string | null): Promise<StockBalance> {
  const db = getDb();
  const v = async (sql: string) =>
    round2(
      ((await db.prepare(sql).get(storeId, itemId, variantId)) as { total: number }).total
    );
  const received = await v(
    "SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_receipts WHERE store_id = ? AND item_id = ? AND variant_id IS ?"
  );
  const issued = await v(
    "SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_issues WHERE store_id = ? AND item_id = ? AND variant_id IS ?"
  );
  const returnedGood = await v(
    "SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_returns WHERE store_id = ? AND item_id = ? AND variant_id IS ? AND condition = 'GOOD'"
  );
  const returnedDamaged = await v(
    "SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_returns WHERE store_id = ? AND item_id = ? AND variant_id IS ? AND condition = 'DAMAGED'"
  );
  const adjustments = await v(
    "SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_adjustments WHERE store_id = ? AND item_id = ? AND variant_id IS ?"
  );
  return {
    received,
    issued,
    returnedGood,
    returnedDamaged,
    adjustments,
    balance: round2(received - issued + returnedGood + adjustments),
  };
}

export interface StockRow extends StockBalance {
  store_id: string;
  store_name: string | null;
  item_id: string;
  item_name: string;
  category_label: string | null;
  unit_label: string | null;
  variant_id: string | null;
  variant_label: string | null;
  min_stock: number;
  low_stock: boolean;
}

/** The stock register: one row per store/item/variant that has at least
 *  one transaction, each with its computed balance and low-stock flag. */
export async function stockRegister(filters: { companyId?: string; storeId?: string; itemId?: string; lowStockOnly?: boolean } = {}): Promise<StockRow[]> {
  const db = getDb();
  const keys = await db
    .prepare(
      `SELECT DISTINCT store_id, item_id, variant_id FROM (
         SELECT store_id, item_id, variant_id FROM inventory_receipts
         UNION ALL SELECT store_id, item_id, variant_id FROM inventory_issues
         UNION ALL SELECT store_id, item_id, variant_id FROM inventory_returns
         UNION ALL SELECT store_id, item_id, variant_id FROM inventory_adjustments
       )`
    )
    .all() as { store_id: string; item_id: string; variant_id: string | null }[];
  const rows: StockRow[] = [];
  for (const k of keys) {
    const store = await getStore(k.store_id);
    const item = await getItem(k.item_id);
    if (!store || !item) continue;
    if (filters.companyId && store.company_id !== filters.companyId) continue;
    if (filters.storeId && k.store_id !== filters.storeId) continue;
    if (filters.itemId && k.item_id !== filters.itemId) continue;
    const variant = k.variant_id ? await getVariant(k.variant_id) : undefined;
    const bal = await stockBalance(k.store_id, k.item_id, k.variant_id);
    const low = bal.balance <= item.min_stock;
    if (filters.lowStockOnly && !low) continue;
    rows.push({
      ...bal,
      store_id: k.store_id,
      store_name: store.name,
      item_id: k.item_id,
      item_name: item.name,
      category_label: item.category_label,
      unit_label: item.unit_label,
      variant_id: k.variant_id,
      variant_label: variant?.label ?? null,
      min_stock: item.min_stock,
      low_stock: low,
    });
  }
  rows.sort((a, b) =>
    a.store_name === b.store_name
      ? a.item_name === b.item_name
        ? (a.variant_label ?? "").localeCompare(b.variant_label ?? "")
        : a.item_name.localeCompare(b.item_name)
      : (a.store_name ?? "").localeCompare(b.store_name ?? "")
  );
  return rows;
}

// ---------------------------------------------------------------------------
// Receipts — purchase cost + linked Chunk 3 expense (spec §12)
// ---------------------------------------------------------------------------

export interface InventoryReceiptRow {
  id: string;
  store_id: string;
  store_name: string | null;
  item_id: string;
  item_name: string;
  variant_id: string | null;
  variant_label: string | null;
  receipt_date: string;
  quantity: number;
  unit_cost: number;
  total_cost: number;
  expense_id: string | null;
  expense_total: number | null;
  reference: string | null;
  remarks: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const RECEIPT_SELECT = `
  r.*, s.name AS store_name, i.name AS item_name, v.label AS variant_label,
  e.total_amount AS expense_total
  FROM inventory_receipts r
  LEFT JOIN inventory_stores s ON s.id = r.store_id
  LEFT JOIN inventory_items i ON i.id = r.item_id
  LEFT JOIN item_variants v ON v.id = r.variant_id
  LEFT JOIN expenses e ON e.id = r.expense_id
`;

export async function getReceipt(id: string): Promise<InventoryReceiptRow | undefined> {
  return await getDb().prepare(`SELECT ${RECEIPT_SELECT} WHERE r.id = ?`).get(id) as unknown as InventoryReceiptRow | undefined;
}

export async function listReceipts(filters: { companyId?: string; storeId?: string; itemId?: string; month?: string } = {}): Promise<InventoryReceiptRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.storeId) { where.push("r.store_id = ?"); params.push(filters.storeId); }
  if (filters.itemId) { where.push("r.item_id = ?"); params.push(filters.itemId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("r.receipt_date >= ? AND r.receipt_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${RECEIPT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY r.receipt_date DESC, r.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as InventoryReceiptRow[];
}

export interface ReceiptInput {
  storeId: string;
  itemId: string;
  variantId?: string | null;
  receiptDate: string;
  quantity: number;
  unitCost: number;
  taxType: TaxType;
  vatRate?: number | null;
  expenseCategoryId: string;
  paymentMethodId: string;
  reference?: string | null;
  remarks?: string | null;
}

/** Validate a receipt (including the expense it will create). Returns an
 *  error message, or null when the input is valid. */
export async function validateReceiptInput(input: ReceiptInput): Promise<string | null> {
  const db = getDb();
  const store = await getStore(input.storeId);
  if (!store) return "Store not found";
  if (!store.is_active) return "Store is deactivated";
  const item = await getItem(input.itemId);
  if (!item) return "Item not found";
  if (!item.is_active) return "Item is deactivated";
  if (item.company_id !== store.company_id) return "The item belongs to a different company than the store";
  if (input.variantId) {
    const variant = await getVariant(input.variantId);
    if (!variant) return "Variant not found";
    if (variant.item_id !== input.itemId) return "The variant belongs to a different item";
    if (!variant.is_active) return "Variant is deactivated";
  }
  if (!isValidDate(input.receiptDate)) return "receiptDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) return "quantity must be more than 0";
  if (!Number.isFinite(input.unitCost) || input.unitCost < 0) return "unitCost must be 0 or more";
  if (input.taxType !== "VAT" && input.taxType !== "NON_VAT") return "taxType must be VAT or NON_VAT";
  if (input.taxType === "VAT" && input.vatRate !== undefined && input.vatRate !== null && (!Number.isFinite(input.vatRate) || input.vatRate <= 0)) {
    return "vatRate must be more than 0 for a VAT purchase";
  }
  if (!await validMasterValue(input.expenseCategoryId, "EXPENSE_CATEGORY")) return "Expense category must be an active expense category";
  if (!await validMasterValue(input.paymentMethodId, "PAYMENT_METHOD")) return "Payment method must be an active payment method";
  return null;
}

/** Insert a validated receipt AND its linked Chunk 3 expense (spec §12:
 *  the purchase is an expense immediately and the stock increases at the
 *  same time). The caller validates first and writes the audit entries.
 *  The expense is a project expense when the store is project-scoped,
 *  company level otherwise; its invoice number is the receipt reference
 *  and its notes name the receipt, so the two rows trace to each other. */
export async function insertReceipt(input: ReceiptInput, createdById: string | null): Promise<{ receipt: InventoryReceiptRow; expense: ExpenseRow }> {
  const db = getDb();
  const store = (await getStore(input.storeId))!;
  const item = (await getItem(input.itemId))!;
  const variant = input.variantId ? await getVariant(input.variantId) : undefined;
  const totalCost = round2(input.quantity * input.unitCost);
  const itemLabel = variant ? `${item.name} (${variant.label})` : item.name;
  const expense = await insertExpense(
    {
      companyId: store.company_id,
      projectId: store.project_id,
      categoryId: input.expenseCategoryId,
      gaCategoryId: null,
      isGAndA: false,
      expenseDate: input.receiptDate,
      taxType: input.taxType,
      baseAmount: totalCost,
      vatRate: input.vatRate ?? null,
      paymentMethodId: input.paymentMethodId,
      pettyCashAllocationId: null,
      party: await masterValueLabel(input.expenseCategoryId) ? `${itemLabel} supplier` : null,
      invoiceNo: input.reference?.trim() || null,
      notes: `Inventory purchase — ${itemLabel} × ${input.quantity} received into ${store.name}`,
      receiptFileId: null,
    },
    createdById
  );
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO inventory_receipts (id, store_id, item_id, variant_id, receipt_date, quantity, unit_cost, total_cost,
       expense_id, reference, remarks, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.storeId, input.itemId, input.variantId || null, input.receiptDate,
    input.quantity, round2(input.unitCost), totalCost, expense.id,
    input.reference?.trim() || null, input.remarks?.trim() || null, createdById, now, now
  );
  return { receipt: (await getReceipt(id))!, expense };
}

// ---------------------------------------------------------------------------
// Issues — early-issue detection, approval, deduction link (spec §12)
// ---------------------------------------------------------------------------

export interface InventoryIssueRow {
  id: string;
  employee_id: string;
  employee_name: string | null;
  employee_code: string | null;
  store_id: string;
  store_name: string | null;
  item_id: string;
  item_name: string;
  variant_id: string | null;
  variant_label: string | null;
  issue_date: string;
  quantity: number;
  remarks: string | null;
  early_issue: number;
  approved_by_id: string | null;
  approved_by_name: string | null;
  approved_at: string | null;
  approval_note: string | null;
  deduction_id: string | null;
  deduction_amount: number | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const ISSUE_SELECT = `
  iss.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  s.name AS store_name, i.name AS item_name, v.label AS variant_label,
  u.full_name AS approved_by_name, d.amount AS deduction_amount
  FROM inventory_issues iss
  LEFT JOIN employees e ON e.id = iss.employee_id
  LEFT JOIN inventory_stores s ON s.id = iss.store_id
  LEFT JOIN inventory_items i ON i.id = iss.item_id
  LEFT JOIN item_variants v ON v.id = iss.variant_id
  LEFT JOIN users u ON u.id = iss.approved_by_id
  LEFT JOIN employee_deductions d ON d.id = iss.deduction_id
`;

export async function getIssue(id: string): Promise<InventoryIssueRow | undefined> {
  return await getDb().prepare(`SELECT ${ISSUE_SELECT} WHERE iss.id = ?`).get(id) as unknown as InventoryIssueRow | undefined;
}

export async function listIssues(filters: { companyId?: string; storeId?: string; itemId?: string; employeeId?: string; month?: string } = {}): Promise<InventoryIssueRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.storeId) { where.push("iss.store_id = ?"); params.push(filters.storeId); }
  if (filters.itemId) { where.push("iss.item_id = ?"); params.push(filters.itemId); }
  if (filters.employeeId) { where.push("iss.employee_id = ?"); params.push(filters.employeeId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("iss.issue_date >= ? AND iss.issue_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${ISSUE_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY iss.issue_date DESC, iss.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as InventoryIssueRow[];
}

/** The employee's most recent prior issue of an item (any variant of the
 *  same item — the interval is per item, spec §12). */
export async function lastIssueFor(employeeId: string, itemId: string, beforeDate?: string): Promise<{ issue_date: string; quantity: number } | undefined> {
  const db = getDb();
  const row = (
    beforeDate
      ? await db.prepare("SELECT issue_date, quantity FROM inventory_issues WHERE employee_id = ? AND item_id = ? AND issue_date < ? ORDER BY issue_date DESC LIMIT 1").get(employeeId, itemId, beforeDate)
      : await db.prepare("SELECT issue_date, quantity FROM inventory_issues WHERE employee_id = ? AND item_id = ? ORDER BY issue_date DESC LIMIT 1").get(employeeId, itemId)
  ) as { issue_date: string; quantity: number } | undefined;
  return row;
}

export interface EarlyIssueCheck {
  early: boolean;
  intervalDays: number | null;
  lastIssueDate: string | null;
  daysSinceLastIssue: number | null;
  earliestNextDate: string | null;
}

/** Early-issue detection (spec §12): an issue is early when the employee's
 *  last issue of the same item is less than the item's re-issue interval
 *  ago. No interval configured, or no prior issue, means never early. */
export async function checkEarlyIssue(employeeId: string, itemId: string, issueDate: string): Promise<EarlyIssueCheck> {
  const item = await getItem(itemId);
  const interval = item?.reissue_interval_days ?? null;
  if (!interval) return { early: false, intervalDays: null, lastIssueDate: null, daysSinceLastIssue: null, earliestNextDate: null };
  const last = await lastIssueFor(employeeId, itemId, issueDate);
  if (!last) return { early: false, intervalDays: interval, lastIssueDate: null, daysSinceLastIssue: null, earliestNextDate: null };
  const daysSince = Math.floor((new Date(issueDate).getTime() - new Date(last.issue_date).getTime()) / 86400000);
  if (daysSince >= interval) {
    return { early: false, intervalDays: interval, lastIssueDate: last.issue_date, daysSinceLastIssue: daysSince, earliestNextDate: null };
  }
  const next = new Date(new Date(last.issue_date).getTime() + interval * 86400000);
  return {
    early: true,
    intervalDays: interval,
    lastIssueDate: last.issue_date,
    daysSinceLastIssue: daysSince,
    earliestNextDate: next.toISOString().slice(0, 10),
  };
}

export interface IssueInput {
  employeeId: string;
  storeId: string;
  itemId: string;
  variantId?: string | null;
  issueDate: string;
  quantity: number;
  remarks?: string | null;
  approved?: boolean;
  approvalNote?: string | null;
  deductionAmount?: number | null;
  deductionTypeId?: string | null;
}

/** Validate an issue. Returns an error message, or null when valid.
 *  The stock-availability block and the early-issue approval requirement
 *  are checked by the caller (they need the live balance / check result),
 *  so this function only validates the fields and references. */
export async function validateIssueInput(input: IssueInput): Promise<string | null> {
  const db = getDb();
  const emp = await db.prepare("SELECT id FROM employees WHERE id = ?").get(input.employeeId) as { id: string } | undefined;
  if (!emp) return "Employee not found";
  const store = await getStore(input.storeId);
  if (!store) return "Store not found";
  if (!store.is_active) return "Store is deactivated";
  const item = await getItem(input.itemId);
  if (!item) return "Item not found";
  if (!item.is_active) return "Item is deactivated";
  if (item.company_id !== store.company_id) return "The item belongs to a different company than the store";
  if (input.variantId) {
    const variant = await getVariant(input.variantId);
    if (!variant) return "Variant not found";
    if (variant.item_id !== input.itemId) return "The variant belongs to a different item";
    if (!variant.is_active) return "Variant is deactivated";
  }
  if (!isValidDate(input.issueDate)) return "issueDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) return "quantity must be more than 0";
  if (input.deductionAmount !== undefined && input.deductionAmount !== null && (!Number.isFinite(input.deductionAmount) || input.deductionAmount <= 0)) {
    return "deductionAmount must be more than 0";
  }
  if (input.deductionTypeId && !await validMasterValue(input.deductionTypeId, "DEDUCTION_TYPE")) {
    return "Deduction type must be an active deduction type";
  }
  return null;
}

/** The default deduction type for an early issue — the seeded
 *  "Early Uniform / PPE Issue" type (spec §12: the early issue can be
 *  linked to a payroll deduction). */
export async function defaultEarlyIssueDeductionTypeId(): Promise<string | null> {
  const row = await getDb()
    .prepare("SELECT id FROM master_list_values WHERE type = 'DEDUCTION_TYPE' AND label = 'Early Uniform / PPE Issue' AND is_active = 1")
    .get() as { id: string } | undefined;
  return row?.id ?? null;
}

/** Insert a validated issue. When early is true the caller has already
 *  confirmed approval (approved = true) — the approval is recorded here
 *  with the actor and timestamp. When a deduction amount is given, a
 *  Chunk 2 employee_deductions row is created and linked (deduction_id);
 *  the deduction is dated the issue date and applies to that month's
 *  payroll run, exactly like a Finance-recorded deduction. */
export async function insertIssue(input: IssueInput, early: EarlyIssueCheck, createdById: string | null): Promise<InventoryIssueRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  let deductionId: string | null = null;
  if (input.deductionAmount) {
    const typeId = input.deductionTypeId ?? await defaultEarlyIssueDeductionTypeId();
    deductionId = cuid();
    const item = (await getItem(input.itemId))!;
    await db.prepare(
      `INSERT INTO employee_deductions (id, employee_id, deduction_type_id, deduction_date, amount, reason, reference, applied_in_run_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    ).run(
      deductionId, input.employeeId, typeId, input.issueDate, round2(input.deductionAmount),
      `Early issue of ${item.name} — before the ${early.intervalDays}-day re-issue interval`,
      `INV-ISSUE-${id.slice(-6).toUpperCase()}`, createdById, now, now
    );
  }
  await db.prepare(
    `INSERT INTO inventory_issues (id, employee_id, store_id, item_id, variant_id, issue_date, quantity, remarks,
       early_issue, approved_by_id, approved_at, approval_note, deduction_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.employeeId, input.storeId, input.itemId, input.variantId || null, input.issueDate,
    input.quantity, input.remarks?.trim() || null,
    early.early ? 1 : 0,
    early.early && input.approved ? createdById : null,
    early.early && input.approved ? now : null,
    early.early && input.approved ? (input.approvalNote?.trim() || null) : null,
    deductionId, createdById, now, now
  );
  return (await getIssue(id))!;
}

// ---------------------------------------------------------------------------
// Returns — Good restocks, Damaged does not (spec §12)
// ---------------------------------------------------------------------------

export interface InventoryReturnRow {
  id: string;
  employee_id: string;
  employee_name: string | null;
  employee_code: string | null;
  store_id: string;
  store_name: string | null;
  item_id: string;
  item_name: string;
  variant_id: string | null;
  variant_label: string | null;
  return_date: string;
  quantity: number;
  condition: "GOOD" | "DAMAGED";
  remarks: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const RETURN_SELECT = `
  ret.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  s.name AS store_name, i.name AS item_name, v.label AS variant_label
  FROM inventory_returns ret
  LEFT JOIN employees e ON e.id = ret.employee_id
  LEFT JOIN inventory_stores s ON s.id = ret.store_id
  LEFT JOIN inventory_items i ON i.id = ret.item_id
  LEFT JOIN item_variants v ON v.id = ret.variant_id
`;

export async function getReturn(id: string): Promise<InventoryReturnRow | undefined> {
  return await getDb().prepare(`SELECT ${RETURN_SELECT} WHERE ret.id = ?`).get(id) as unknown as InventoryReturnRow | undefined;
}

export async function listReturns(filters: { companyId?: string; storeId?: string; itemId?: string; employeeId?: string; condition?: string; month?: string } = {}): Promise<InventoryReturnRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.storeId) { where.push("ret.store_id = ?"); params.push(filters.storeId); }
  if (filters.itemId) { where.push("ret.item_id = ?"); params.push(filters.itemId); }
  if (filters.employeeId) { where.push("ret.employee_id = ?"); params.push(filters.employeeId); }
  if (filters.condition) { where.push("ret.condition = ?"); params.push(filters.condition); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("ret.return_date >= ? AND ret.return_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${RETURN_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY ret.return_date DESC, ret.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as InventoryReturnRow[];
}

export interface ReturnInput {
  employeeId: string;
  storeId: string;
  itemId: string;
  variantId?: string | null;
  returnDate: string;
  quantity: number;
  condition: "GOOD" | "DAMAGED";
  remarks?: string | null;
}

export async function validateReturnInput(input: ReturnInput): Promise<string | null> {
  const db = getDb();
  const emp = await db.prepare("SELECT id FROM employees WHERE id = ?").get(input.employeeId) as { id: string } | undefined;
  if (!emp) return "Employee not found";
  const store = await getStore(input.storeId);
  if (!store) return "Store not found";
  if (!store.is_active) return "Store is deactivated";
  const item = await getItem(input.itemId);
  if (!item) return "Item not found";
  if (!item.is_active) return "Item is deactivated";
  if (item.company_id !== store.company_id) return "The item belongs to a different company than the store";
  if (input.variantId) {
    const variant = await getVariant(input.variantId);
    if (!variant) return "Variant not found";
    if (variant.item_id !== input.itemId) return "The variant belongs to a different item";
    if (!variant.is_active) return "Variant is deactivated";
  }
  if (!isValidDate(input.returnDate)) return "returnDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.quantity) || input.quantity <= 0) return "quantity must be more than 0";
  if (input.condition !== "GOOD" && input.condition !== "DAMAGED") return "condition must be GOOD or DAMAGED";
  return null;
}

export async function insertReturn(input: ReturnInput, createdById: string | null): Promise<InventoryReturnRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO inventory_returns (id, employee_id, store_id, item_id, variant_id, return_date, quantity, condition, remarks, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.employeeId, input.storeId, input.itemId, input.variantId || null, input.returnDate,
    input.quantity, input.condition, input.remarks?.trim() || null, createdById, now, now
  );
  return (await getReturn(id))!;
}

// ---------------------------------------------------------------------------
// Holdings — per employee, Issued − Returned (spec §12)
// ---------------------------------------------------------------------------

export interface HoldingRow {
  employee_id: string;
  employee_name: string | null;
  employee_code: string | null;
  item_id: string;
  item_name: string;
  category_label: string | null;
  unit_label: string | null;
  variant_id: string | null;
  variant_label: string | null;
  issued: number;
  returned_good: number;
  returned_damaged: number;
  held: number;
}

/** Employee holdings: one row per employee/item/variant with any issue.
 *  Held = Issued − Returned (all returns — a Damaged return also leaves
 *  the employee's hands, it just does not go back into stock). */
export async function employeeHoldings(filters: { employeeId?: string; itemId?: string } = {}): Promise<HoldingRow[]> {
  const db = getDb();
  const keys = await db
    .prepare(
      `SELECT DISTINCT employee_id, item_id, variant_id FROM (
         SELECT employee_id, item_id, variant_id FROM inventory_issues
         UNION ALL SELECT employee_id, item_id, variant_id FROM inventory_returns
       )`
    )
    .all() as { employee_id: string; item_id: string; variant_id: string | null }[];
  const rows: HoldingRow[] = [];
  for (const k of keys) {
    if (filters.employeeId && k.employee_id !== filters.employeeId) continue;
    if (filters.itemId && k.item_id !== filters.itemId) continue;
    const emp = await db.prepare("SELECT full_name, employee_code FROM employees WHERE id = ?").get(k.employee_id) as { full_name: string; employee_code: string } | undefined;
    const item = await getItem(k.item_id);
    if (!emp || !item) continue;
    const variant = k.variant_id ? await getVariant(k.variant_id) : undefined;
    const issued = round2(
      ((await db.prepare("SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_issues WHERE employee_id = ? AND item_id = ? AND variant_id IS ?").get(k.employee_id, k.item_id, k.variant_id)) as { total: number }).total
    );
    const returnedGood = round2(
      ((await db.prepare("SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_returns WHERE employee_id = ? AND item_id = ? AND variant_id IS ? AND condition = 'GOOD'").get(k.employee_id, k.item_id, k.variant_id)) as { total: number }).total
    );
    const returnedDamaged = round2(
      ((await db.prepare("SELECT COALESCE(SUM(quantity), 0) AS total FROM inventory_returns WHERE employee_id = ? AND item_id = ? AND variant_id IS ? AND condition = 'DAMAGED'").get(k.employee_id, k.item_id, k.variant_id)) as { total: number }).total
    );
    rows.push({
      employee_id: k.employee_id,
      employee_name: emp.full_name,
      employee_code: emp.employee_code,
      item_id: k.item_id,
      item_name: item.name,
      category_label: item.category_label,
      unit_label: item.unit_label,
      variant_id: k.variant_id,
      variant_label: variant?.label ?? null,
      issued,
      returned_good: returnedGood,
      returned_damaged: returnedDamaged,
      held: round2(issued - returnedGood - returnedDamaged),
    });
  }
  rows.sort((a, b) =>
    a.employee_code === b.employee_code
      ? a.item_name.localeCompare(b.item_name)
      : (a.employee_code ?? "").localeCompare(b.employee_code ?? "")
  );
  return rows;
}

/** What one employee currently holds of one item/variant — the guard a
 *  return is checked against (a return may not exceed the holding). */
export async function holdingFor(employeeId: string, itemId: string, variantId: string | null): Promise<number> {
  const row = (await employeeHoldings({ employeeId, itemId })).find((h) => h.variant_id === variantId);
  return row?.held ?? 0;
}

// ---------------------------------------------------------------------------
// Adjustments — API-only (spec §12 / live UI)
// ---------------------------------------------------------------------------

export interface InventoryAdjustmentRow {
  id: string;
  store_id: string;
  store_name: string | null;
  item_id: string;
  item_name: string;
  variant_id: string | null;
  variant_label: string | null;
  adjustment_date: string;
  quantity: number;
  reason: string;
  created_by_id: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export const ADJUSTMENT_SELECT = `
  a.*, s.name AS store_name, i.name AS item_name, v.label AS variant_label,
  u.full_name AS created_by_name
  FROM inventory_adjustments a
  LEFT JOIN inventory_stores s ON s.id = a.store_id
  LEFT JOIN inventory_items i ON i.id = a.item_id
  LEFT JOIN item_variants v ON v.id = a.variant_id
  LEFT JOIN users u ON u.id = a.created_by_id
`;

export async function getAdjustment(id: string): Promise<InventoryAdjustmentRow | undefined> {
  return await getDb().prepare(`SELECT ${ADJUSTMENT_SELECT} WHERE a.id = ?`).get(id) as unknown as InventoryAdjustmentRow | undefined;
}

export async function listAdjustments(filters: { companyId?: string; storeId?: string; itemId?: string; month?: string } = {}): Promise<InventoryAdjustmentRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.storeId) { where.push("a.store_id = ?"); params.push(filters.storeId); }
  if (filters.itemId) { where.push("a.item_id = ?"); params.push(filters.itemId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("a.adjustment_date >= ? AND a.adjustment_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${ADJUSTMENT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY a.adjustment_date DESC, a.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as InventoryAdjustmentRow[];
}

export interface AdjustmentInput {
  storeId: string;
  itemId: string;
  variantId?: string | null;
  adjustmentDate: string;
  quantity: number;
  reason: string;
}

export async function validateAdjustmentInput(input: AdjustmentInput): Promise<string | null> {
  const store = await getStore(input.storeId);
  if (!store) return "Store not found";
  if (!store.is_active) return "Store is deactivated";
  const item = await getItem(input.itemId);
  if (!item) return "Item not found";
  if (!item.is_active) return "Item is deactivated";
  if (item.company_id !== store.company_id) return "The item belongs to a different company than the store";
  if (input.variantId) {
    const variant = await getVariant(input.variantId);
    if (!variant) return "Variant not found";
    if (variant.item_id !== input.itemId) return "The variant belongs to a different item";
    if (!variant.is_active) return "Variant is deactivated";
  }
  if (!isValidDate(input.adjustmentDate)) return "adjustmentDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.quantity) || input.quantity === 0) return "quantity must not be 0 (positive adds stock, negative removes it)";
  if (!input.reason || !String(input.reason).trim()) return "reason is required — every adjustment needs a reason";
  return null;
}

export async function insertAdjustment(input: AdjustmentInput, createdById: string | null): Promise<InventoryAdjustmentRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO inventory_adjustments (id, store_id, item_id, variant_id, adjustment_date, quantity, reason, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.storeId, input.itemId, input.variantId || null, input.adjustmentDate,
    input.quantity, String(input.reason).trim(), createdById, now, now
  );
  return (await getAdjustment(id))!;
}

// ---------------------------------------------------------------------------
// Monthly view
// ---------------------------------------------------------------------------

export async function monthlyInventory(month: string, filters: { companyId?: string; storeId?: string } = {}): Promise<{
  month: string;
  label: string;
  receipts: number;
  receiptQuantity: number;
  receiptCost: number;
  issues: number;
  issueQuantity: number;
  returns: number;
  returnedGoodQuantity: number;
  returnedDamagedQuantity: number;
  adjustments: number;
  adjustmentQuantity: number;
  byDay: { date: string; received: number; issued: number; returnedGood: number; returnedDamaged: number; adjustments: number; receiptCost: number }[];
}> {
  const receipts = await listReceipts({ ...filters, month });
  const issues = await listIssues({ ...filters, month });
  const returns = await listReturns({ ...filters, month });
  const adjustments = await listAdjustments({ ...filters, month });
  const byDayMap = new Map<string, { received: number; issued: number; returnedGood: number; returnedDamaged: number; adjustments: number; receiptCost: number }>();
  const bump = (date: string, field: "received" | "issued" | "returnedGood" | "returnedDamaged" | "adjustments" | "receiptCost", n: number) => {
    const d = byDayMap.get(date) ?? { received: 0, issued: 0, returnedGood: 0, returnedDamaged: 0, adjustments: 0, receiptCost: 0 };
    d[field] = round2(d[field] + n);
    byDayMap.set(date, d);
  };
  let receiptQuantity = 0, receiptCost = 0;
  for (const r of receipts) { receiptQuantity = round2(receiptQuantity + r.quantity); receiptCost = round2(receiptCost + r.total_cost); bump(r.receipt_date, "received", r.quantity); bump(r.receipt_date, "receiptCost", r.total_cost); }
  let issueQuantity = 0;
  for (const i of issues) { issueQuantity = round2(issueQuantity + i.quantity); bump(i.issue_date, "issued", i.quantity); }
  let returnedGoodQuantity = 0, returnedDamagedQuantity = 0;
  for (const r of returns) {
    if (r.condition === "GOOD") { returnedGoodQuantity = round2(returnedGoodQuantity + r.quantity); bump(r.return_date, "returnedGood", r.quantity); }
    else { returnedDamagedQuantity = round2(returnedDamagedQuantity + r.quantity); bump(r.return_date, "returnedDamaged", r.quantity); }
  }
  let adjustmentQuantity = 0;
  for (const a of adjustments) { adjustmentQuantity = round2(adjustmentQuantity + a.quantity); bump(a.adjustment_date, "adjustments", a.quantity); }
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, ...v }));
  return {
    month,
    label: monthLabel(month),
    receipts: receipts.length,
    receiptQuantity,
    receiptCost,
    issues: issues.length,
    issueQuantity,
    returns: returns.length,
    returnedGoodQuantity,
    returnedDamagedQuantity,
    adjustments: adjustments.length,
    adjustmentQuantity,
    byDay,
  };
}

// ---------------------------------------------------------------------------
// Exports (spec §15) — stock register + issues.
// ---------------------------------------------------------------------------

export const STOCK_CSV_COLUMNS = [
  "Store",
  "Item",
  "Variant",
  "Category",
  "Unit",
  "Received",
  "Issued",
  "Returned (Good)",
  "Returned (Damaged)",
  "Adjustments",
  "Balance",
  "Min. Stock",
  "Low Stock",
] as const;

export function stockCsvRow(r: StockRow): Record<string, unknown> {
  return {
    Store: r.store_name ?? "",
    Item: r.item_name,
    Variant: r.variant_label ?? "",
    Category: r.category_label ?? "",
    Unit: r.unit_label ?? "",
    Received: r.received,
    Issued: r.issued,
    "Returned (Good)": r.returnedGood,
    "Returned (Damaged)": r.returnedDamaged,
    Adjustments: r.adjustments,
    Balance: r.balance,
    "Min. Stock": r.min_stock,
    "Low Stock": r.low_stock ? "Yes" : "No",
  };
}

export const ISSUE_CSV_COLUMNS = [
  "Issue Date",
  "Employee",
  "Employee Code",
  "Store",
  "Item",
  "Variant",
  "Quantity",
  "Early Issue",
  "Approved By",
  "Deduction (SAR)",
  "Remarks",
] as const;

export function issueCsvRow(i: InventoryIssueRow): Record<string, unknown> {
  return {
    "Issue Date": i.issue_date,
    Employee: i.employee_name ?? "",
    "Employee Code": i.employee_code ?? "",
    Store: i.store_name ?? "",
    Item: i.item_name,
    Variant: i.variant_label ?? "",
    Quantity: i.quantity,
    "Early Issue": i.early_issue ? "Yes" : "No",
    "Approved By": i.approved_by_name ?? "",
    "Deduction (SAR)": i.deduction_amount ?? "",
    Remarks: i.remarks ?? "",
  };
}

// ---------------------------------------------------------------------------
// Extra exports (spec §15) — receipts, returns, adjustments, items,
// employee holdings. Formats designed in Chunk 8 (no existing format
// was supplied).
// ---------------------------------------------------------------------------

/** Receipt CSV: one row per receipt. Total Cost is the linked expense
 *  total (the same purchase — never counted twice, Chunk 5 contract). */
export const RECEIPT_CSV_COLUMNS = [
  "Receipt Date",
  "Store",
  "Item",
  "Variant",
  "Quantity",
  "Unit Cost (SAR)",
  "Total Cost (SAR)",
  "Reference",
  "Remarks",
] as const;

export function receiptCsvRow(r: InventoryReceiptRow): Record<string, unknown> {
  return {
    "Receipt Date": r.receipt_date,
    Store: r.store_name ?? "",
    Item: r.item_name,
    Variant: r.variant_label ?? "",
    Quantity: r.quantity,
    "Unit Cost (SAR)": r.unit_cost,
    "Total Cost (SAR)": r.total_cost,
    Reference: r.reference ?? "",
    Remarks: r.remarks ?? "",
  };
}

/** Return CSV: one row per return. GOOD returns restock, DAMAGED do not
 *  (Chunk 5) — the Condition column carries that distinction. */
export const RETURN_CSV_COLUMNS = [
  "Return Date",
  "Employee",
  "Employee Code",
  "Store",
  "Item",
  "Variant",
  "Quantity",
  "Condition",
  "Remarks",
] as const;

export function returnCsvRow(r: InventoryReturnRow): Record<string, unknown> {
  return {
    "Return Date": r.return_date,
    Employee: r.employee_name ?? "",
    "Employee Code": r.employee_code ?? "",
    Store: r.store_name ?? "",
    Item: r.item_name,
    Variant: r.variant_label ?? "",
    Quantity: r.quantity,
    Condition: r.condition === "GOOD" ? "Good (restocked)" : "Damaged (not restocked)",
    Remarks: r.remarks ?? "",
  };
}

/** Adjustment CSV: one row per API-only adjustment (positive = found /
 *  corrected up, negative = loss / correction down). */
export const ADJUSTMENT_CSV_COLUMNS = [
  "Adjustment Date",
  "Store",
  "Item",
  "Variant",
  "Quantity",
  "Reason",
  "Entered By",
] as const;

export function adjustmentCsvRow(a: InventoryAdjustmentRow): Record<string, unknown> {
  return {
    "Adjustment Date": a.adjustment_date,
    Store: a.store_name ?? "",
    Item: a.item_name,
    Variant: a.variant_label ?? "",
    Quantity: a.quantity,
    Reason: a.reason,
    "Entered By": a.created_by_name ?? "",
  };
}

/** Item CSV: one row per item (master data), with its minimum stock and
 *  re-issue interval — the low-stock threshold the stock register uses. */
export const ITEM_CSV_COLUMNS = [
  "Item",
  "Category",
  "Unit",
  "Minimum Stock",
  "Re-issue Interval (Days)",
  "Active",
  "Description",
] as const;

export function itemCsvRow(i: InventoryItemRow): Record<string, unknown> {
  return {
    Item: i.name,
    Category: i.category_label ?? "",
    Unit: i.unit_label ?? "",
    "Minimum Stock": i.min_stock,
    "Re-issue Interval (Days)": i.reissue_interval_days ?? "",
    Active: i.is_active === 1 ? "Yes" : "No",
    Description: i.description ?? "",
  };
}

/** Employee-holding CSV: one row per employee / item / variant held.
 *  Held = Issued − Returned (all returns). */
export const HOLDING_CSV_COLUMNS = [
  "Employee",
  "Employee Code",
  "Item",
  "Variant",
  "Issued",
  "Returned (Good)",
  "Returned (Damaged)",
  "Held",
] as const;

export function holdingCsvRow(h: HoldingRow): Record<string, unknown> {
  return {
    Employee: h.employee_name ?? "",
    "Employee Code": h.employee_code ?? "",
    Item: h.item_name,
    Variant: h.variant_label ?? "",
    Issued: h.issued,
    "Returned (Good)": h.returned_good,
    "Returned (Damaged)": h.returned_damaged,
    Held: h.held,
  };
}
