// Finance spending helpers (Chunk 3, spec §7.1–§7.5).
// One shared module used by every petty-cash / expense / G&A API route
// and the expense export, so balance, VAT and category rules live in
// exactly one place — no route re-implements them.
//
// Petty cash (spec §7.1): Finance allocates cash to a foreman (no login —
// the recipient is a free-text name) for a project, or at company level.
// Site expenses and worker advances reduce the balance:
//   Remaining = Allocated − Petty-cash expenses − Linked worker advances.
// Spec example: 5,000 − 3,700 − 500 = 800. The balance is always
// COMPUTED from the transactions, never stored, so it can never drift.
//
// Balance rule (Chunk 3 decision — recorded in chunks/03-finance-spending.md):
// a petty-cash expense or a petty-cash-linked advance that would take an
// allocation's remaining balance below zero is BLOCKED with a 400 and a
// clear message naming the remaining balance. Finance must allocate more
// cash (or use a direct payment) instead. Likewise an allocation amount
// may not be reduced below what has already been spent from it.
//
// Expenses (spec §7.2–§7.3): ONE expense model for project expenses and
// direct payments — Payment Method is what distinguishes them (spec §7.3).
//   - VAT: vatRate required (> 0); vatAmount = round2(base × rate ÷ 100);
//     total = base + vat. Non-VAT: vat 0, total = base.
//   - Payment Method "Petty Cash" requires a petty-cash allocation id;
//     any other method must NOT carry one.
// Company G&A (spec §7.5): the same expense model with isGAndA = 1 —
// project is always NULL, gaCategoryId is set, categoryId is NULL. G&A
// feeds the Company P&L in Chunk 7 (see the Chunk 7 contract in
// chunks/03-finance-spending.md).
//
// Worker advances (spec §7.1 / §7.4): the advances model is Chunk 2's
// employee_advances — it is NOT duplicated here. A petty-cash advance is
// an employee_advances row plus a row in petty_cash_advance_links tying
// it to one allocation. The full advance amount is subtracted from the
// allocation balance, whether or not payroll has recovered it yet (the
// cash has left the allocation).
import { getDb, cuid, nowIso } from "./db";
import { round2, isValidDate, monthRange, monthLabel } from "./payroll";

export { round2, isValidDate, monthRange, monthLabel };

export const SAUDI_VAT_RATE = 15; // default VAT rate shown on the form (Saudi VAT, 15%)

export type TaxType = "VAT" | "NON_VAT";

export interface AllocationBalance {
  allocated: number;
  expensesTotal: number; // sum of total_amount of petty-cash expenses on this allocation
  advancesTotal: number; // sum of linked worker advance amounts
  spent: number; // expensesTotal + advancesTotal
  remaining: number;
}

export interface PettyCashAllocationRow {
  id: string;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  foreman_name: string;
  allocation_date: string;
  amount: number;
  reference: string | null;
  notes: string | null;
  attachment_file_id: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const ALLOCATION_SELECT = `
  a.*, c.name AS company_name, p.name AS project_name
  FROM petty_cash_allocations a
  LEFT JOIN companies c ON c.id = a.company_id
  LEFT JOIN projects p ON p.id = a.project_id
`;

export async function getAllocation(id: string): Promise<PettyCashAllocationRow | undefined> {
  return await getDb().prepare(`SELECT ${ALLOCATION_SELECT} WHERE a.id = ?`).get(id) as unknown as PettyCashAllocationRow | undefined;
}

/** The allocation balance, computed from live transactions. Optional
 *  exclusions let an edit re-check the balance without counting the row
 *  being edited against itself. */
export async function allocationBalance(
  allocationId: string,
  exclude?: { expenseId?: string; advanceId?: string }
): Promise<AllocationBalance> {
  const db = getDb();
  const alloc = await db.prepare("SELECT amount FROM petty_cash_allocations WHERE id = ?").get(allocationId) as { amount: number } | undefined;
  if (!alloc) throw new Error(`Petty-cash allocation not found: ${allocationId}`);
  const expParams: (string | number)[] = [allocationId];
  let expSql = "SELECT COALESCE(SUM(total_amount), 0) AS total FROM expenses WHERE petty_cash_allocation_id = ?";
  if (exclude?.expenseId) { expSql += " AND id != ?"; expParams.push(exclude.expenseId); }
  const expensesTotal = round2(((await db.prepare(expSql).get(...expParams)) as { total: number }).total);
  const advParams: (string | number)[] = [allocationId];
  let advSql = `SELECT COALESCE(SUM(ea.amount), 0) AS total FROM petty_cash_advance_links l
    JOIN employee_advances ea ON ea.id = l.advance_id WHERE l.allocation_id = ?`;
  if (exclude?.advanceId) { advSql += " AND l.advance_id != ?"; advParams.push(exclude.advanceId); }
  const advancesTotal = round2(((await db.prepare(advSql).get(...advParams)) as { total: number }).total);
  const spent = round2(expensesTotal + advancesTotal);
  return { allocated: round2(alloc.amount), expensesTotal, advancesTotal, spent, remaining: round2(alloc.amount - spent) };
}

export async function allocationWithBalance(id: string): Promise<(PettyCashAllocationRow & { balance: AllocationBalance }) | undefined> {
  const row = await getAllocation(id);
  if (!row) return undefined;
  return { ...row, balance: await allocationBalance(id) };
}

export async function listAllocations(companyId?: string): Promise<(PettyCashAllocationRow & { balance: AllocationBalance })[]> {
  const db = getDb();
  const rows = (
    companyId
      ? await db.prepare(`SELECT ${ALLOCATION_SELECT} WHERE a.company_id = ? ORDER BY a.allocation_date DESC`).all(companyId)
      : await db.prepare(`SELECT ${ALLOCATION_SELECT} ORDER BY a.allocation_date DESC`).all()
  ) as unknown as PettyCashAllocationRow[];
  return await Promise.all(rows.map(async (r) => ({ ...r, balance: await allocationBalance(r.id) })));
}

// ---------------------------------------------------------------------------
// Expenses (project expenses, direct payments, G&A — one model, spec §7)
// ---------------------------------------------------------------------------

export interface ExpenseRow {
  id: string;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  category_id: string | null;
  category_label: string | null;
  ga_category_id: string | null;
  ga_category_label: string | null;
  is_g_and_a: number;
  expense_date: string;
  tax_type: TaxType;
  base_amount: number;
  vat_rate: number | null;
  vat_amount: number;
  total_amount: number;
  payment_method_id: string;
  payment_method_label: string | null;
  petty_cash_allocation_id: string | null;
  petty_cash_foreman: string | null;
  party: string | null;
  invoice_no: string | null;
  notes: string | null;
  receipt_file_id: string | null;
  receipt_file_name: string | null;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const EXPENSE_SELECT = `
  e.*, c.name AS company_name, p.name AS project_name,
  cat.label AS category_label, ga.label AS ga_category_label,
  pm.label AS payment_method_label, pc.foreman_name AS petty_cash_foreman,
  f.original_name AS receipt_file_name
  FROM expenses e
  LEFT JOIN companies c ON c.id = e.company_id
  LEFT JOIN projects p ON p.id = e.project_id
  LEFT JOIN master_list_values cat ON cat.id = e.category_id
  LEFT JOIN master_list_values ga ON ga.id = e.ga_category_id
  LEFT JOIN master_list_values pm ON pm.id = e.payment_method_id
  LEFT JOIN petty_cash_allocations pc ON pc.id = e.petty_cash_allocation_id
  LEFT JOIN file_assets f ON f.id = e.receipt_file_id
`;

export async function getExpense(id: string): Promise<ExpenseRow | undefined> {
  return await getDb().prepare(`SELECT ${EXPENSE_SELECT} WHERE e.id = ?`).get(id) as unknown as ExpenseRow | undefined;
}

export interface ExpenseFilters {
  companyId?: string;
  projectId?: string;
  categoryId?: string;
  gaCategoryId?: string;
  taxType?: TaxType;
  paymentMethodId?: string;
  allocationId?: string;
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
  month?: string; // YYYY-MM
  kind?: "all" | "project" | "ganda"; // project expenses vs Company G&A
  search?: string; // invoice no., party, notes
}

export async function listExpenses(filters: ExpenseFilters = {}): Promise<ExpenseRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("e.company_id = ?"); params.push(filters.companyId); }
  if (filters.projectId) { where.push("e.project_id = ?"); params.push(filters.projectId); }
  if (filters.categoryId) { where.push("e.category_id = ?"); params.push(filters.categoryId); }
  if (filters.gaCategoryId) { where.push("e.ga_category_id = ?"); params.push(filters.gaCategoryId); }
  if (filters.taxType) { where.push("e.tax_type = ?"); params.push(filters.taxType); }
  if (filters.paymentMethodId) { where.push("e.payment_method_id = ?"); params.push(filters.paymentMethodId); }
  if (filters.allocationId) { where.push("e.petty_cash_allocation_id = ?"); params.push(filters.allocationId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("e.expense_date >= ? AND e.expense_date <= ?");
    params.push(start, end);
  } else {
    if (filters.from) { where.push("e.expense_date >= ?"); params.push(filters.from); }
    if (filters.to) { where.push("e.expense_date <= ?"); params.push(filters.to); }
  }
  if (filters.kind === "project") where.push("e.is_g_and_a = 0");
  if (filters.kind === "ganda") where.push("e.is_g_and_a = 1");
  if (filters.search) {
    where.push("(e.invoice_no LIKE ? OR e.party LIKE ? OR e.notes LIKE ?)");
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  const sql = `SELECT ${EXPENSE_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY e.expense_date DESC, e.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as ExpenseRow[];
}

/** VAT math, in one place: VAT amount = base × rate ÷ 100, total = base + VAT. */
export function vatAmounts(taxType: TaxType, baseAmount: number, vatRate: number | null): { vatRate: number | null; vatAmount: number; totalAmount: number } {
  const base = round2(baseAmount);
  if (taxType === "VAT") {
    const rate = vatRate ?? SAUDI_VAT_RATE;
    const vat = round2((base * rate) / 100);
    return { vatRate: rate, vatAmount: vat, totalAmount: round2(base + vat) };
  }
  return { vatRate: null, vatAmount: 0, totalAmount: base };
}

export async function validMasterValue(id: string, type: string): Promise<boolean> {
  const row = await getDb()
    .prepare("SELECT id FROM master_list_values WHERE id = ? AND type = ? AND is_active = 1")
    .get(id, type) as { id: string } | undefined;
  return !!row;
}

export async function masterValueLabel(id: string): Promise<string | null> {
  const row = await getDb().prepare("SELECT label FROM master_list_values WHERE id = ?").get(id) as { label: string } | undefined;
  return row?.label ?? null;
}

export interface ExpenseInput {
  companyId: string;
  projectId?: string | null;
  categoryId?: string | null; // project expenses
  gaCategoryId?: string | null; // G&A
  isGAndA: boolean;
  expenseDate: string;
  taxType: TaxType;
  baseAmount: number;
  vatRate?: number | null;
  paymentMethodId: string;
  pettyCashAllocationId?: string | null;
  party?: string | null;
  invoiceNo?: string | null;
  notes?: string | null;
  receiptFileId?: string | null;
}

/** Build an ExpenseInput from a request body. Shared by the expenses
 *  and G&A routes so the field mapping lives in one place. */
export function expenseInputFromBody(body: Record<string, unknown>, isGAndA: boolean): ExpenseInput {
  return {
    companyId: String(body.companyId || ""),
    projectId: body.projectId ? String(body.projectId) : null,
    categoryId: body.categoryId ? String(body.categoryId) : null,
    gaCategoryId: body.gaCategoryId ? String(body.gaCategoryId) : null,
    isGAndA,
    expenseDate: String(body.expenseDate || body.date || ""),
    taxType: (String(body.taxType || "NON_VAT").toUpperCase() === "VAT" ? "VAT" : "NON_VAT") as TaxType,
    baseAmount: Number(body.baseAmount ?? body.amount),
    vatRate: body.vatRate === undefined || body.vatRate === null || body.vatRate === "" ? null : Number(body.vatRate),
    paymentMethodId: String(body.paymentMethodId || ""),
    pettyCashAllocationId: body.pettyCashAllocationId ? String(body.pettyCashAllocationId) : null,
    party: body.party ? String(body.party) : null,
    invoiceNo: body.invoiceNo ? String(body.invoiceNo) : null,
    notes: body.notes ? String(body.notes) : null,
    receiptFileId: body.receiptFileId ? String(body.receiptFileId) : null,
  };
}

/** Validate an expense (project or G&A). Returns an error message, or
 *  null when the input is valid. The petty-cash balance check is separate
 *  (checkPettyCashRoom), because edits need to exclude the row itself. */
export async function validateExpenseInput(input: ExpenseInput): Promise<string | null> {
  const db = getDb();
  const company = await db.prepare("SELECT id FROM companies WHERE id = ?").get(input.companyId) as { id: string } | undefined;
  if (!company) return "Company not found";
  if (!isValidDate(input.expenseDate)) return "expenseDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.baseAmount) || input.baseAmount < 0) return "baseAmount must be 0 or more";
  if (input.taxType !== "VAT" && input.taxType !== "NON_VAT") return "taxType must be VAT or NON_VAT";
  if (input.taxType === "VAT" && input.vatRate !== undefined && input.vatRate !== null && (!Number.isFinite(input.vatRate) || input.vatRate <= 0)) {
    return "vatRate must be more than 0 for a VAT expense";
  }
  if (!await validMasterValue(input.paymentMethodId, "PAYMENT_METHOD")) return "Payment method must be an active payment method";
  const methodLabel = await masterValueLabel(input.paymentMethodId);
  if (input.isGAndA) {
    if (input.projectId) return "A Company G&A expense has no project — it is company level";
    if (!input.gaCategoryId || !await validMasterValue(input.gaCategoryId, "GA_CATEGORY")) return "G&A category must be an active G&A category";
    if (input.categoryId) return "A Company G&A expense uses a G&A category, not an expense category";
  } else {
    if (!input.categoryId || !await validMasterValue(input.categoryId, "EXPENSE_CATEGORY")) return "Category must be an active expense category";
    if (input.gaCategoryId) return "A project expense uses an expense category, not a G&A category";
    if (input.projectId) {
      const proj = await db.prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(input.projectId, input.companyId) as { id: string } | undefined;
      if (!proj) return "Project not found in this company";
    }
  }
  // Payment method and allocation must agree (spec §7.3 — the method is
  // what distinguishes a petty-cash expense from a direct payment).
  if (methodLabel === "Petty Cash") {
    if (!input.pettyCashAllocationId) return "A Petty Cash expense needs a petty-cash allocation";
    const alloc = await getAllocation(input.pettyCashAllocationId);
    if (!alloc) return "Petty-cash allocation not found";
    if (alloc.company_id !== input.companyId) return "The petty-cash allocation belongs to a different company";
    if (input.projectId && alloc.project_id && alloc.project_id !== input.projectId) {
      return "The petty-cash allocation is for a different project";
    }
  } else if (input.pettyCashAllocationId) {
    return "Only a Petty Cash payment may link a petty-cash allocation";
  }
  if (input.receiptFileId) {
    const f = await db.prepare("SELECT id FROM file_assets WHERE id = ?").get(input.receiptFileId) as { id: string } | undefined;
    if (!f) return "Receipt file not found";
  }
  return null;
}

/** The hard balance rule: a petty-cash expense is blocked when its total
 *  would take the allocation's remaining balance below zero. Returns an
 *  error message, or null when there is room. */
export async function checkPettyCashRoom(allocationId: string, totalAmount: number, excludeExpenseId?: string): Promise<string | null> {
  const balance = await allocationBalance(allocationId, excludeExpenseId ? { expenseId: excludeExpenseId } : undefined);
  if (round2(totalAmount) > balance.remaining) {
    return `This expense (SAR ${round2(totalAmount).toLocaleString("en-US")}) exceeds the remaining petty-cash balance of SAR ${balance.remaining.toLocaleString("en-US")} — allocate more cash or use a direct payment`;
  }
  return null;
}

/** Insert a validated expense. The caller validates first (validateExpenseInput
 *  + checkPettyCashRoom) and writes the audit entry. */
export async function insertExpense(input: ExpenseInput, createdById: string | null): Promise<ExpenseRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  const vat = vatAmounts(input.taxType, input.baseAmount, input.vatRate ?? null);
  await db.prepare(
    `INSERT INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
       tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
       party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.companyId, input.projectId || null, input.isGAndA ? null : input.categoryId || null,
    input.isGAndA ? input.gaCategoryId || null : null, input.isGAndA ? 1 : 0, input.expenseDate,
    input.taxType, round2(input.baseAmount), vat.vatRate, vat.vatAmount, vat.totalAmount,
    input.paymentMethodId, input.pettyCashAllocationId || null,
    input.party?.trim() || null, input.invoiceNo?.trim() || null, input.notes?.trim() || null,
    input.receiptFileId || null, createdById, now, now
  );
  return (await getExpense(id))!;
}

/** Monthly expense totals for a month + filters — the period summary on
 *  the monthly expenses page and the figures Chunk 7's P&L will reuse. */
export async function monthlyExpenseTotals(month: string, filters: Omit<ExpenseFilters, "month"> = {}): Promise<{
  month: string;
  label: string;
  count: number;
  baseTotal: number;
  vatTotal: number;
  total: number;
  categories: number;
  avgPerExpense: number | null;
  byDay: { date: string; count: number; base: number; vat: number; total: number }[];
}> {
  const rows = await listExpenses({ ...filters, month });
  const baseTotal = round2(rows.reduce((s, r) => s + r.base_amount, 0));
  const vatTotal = round2(rows.reduce((s, r) => s + r.vat_amount, 0));
  const total = round2(rows.reduce((s, r) => s + r.total_amount, 0));
  const cats = new Set(rows.map((r) => r.category_id ?? r.ga_category_id));
  const byDayMap = new Map<string, { count: number; base: number; vat: number; total: number }>();
  for (const r of rows) {
    const d = byDayMap.get(r.expense_date) ?? { count: 0, base: 0, vat: 0, total: 0 };
    d.count += 1;
    d.base = round2(d.base + r.base_amount);
    d.vat = round2(d.vat + r.vat_amount);
    d.total = round2(d.total + r.total_amount);
    byDayMap.set(r.expense_date, d);
  }
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, ...v }));
  return {
    month,
    label: monthLabel(month),
    count: rows.length,
    baseTotal,
    vatTotal,
    total,
    categories: cats.size,
    avgPerExpense: rows.length ? round2(total / rows.length) : null,
    byDay,
  };
}

/** Monthly petty-cash summary — allocations in the month, what was spent
 *  from them in the month, balance held, utilisation, and daily movement.
 *  "Spent" counts every petty-cash expense and linked advance DATED in
 *  the month (against any allocation of the company), not only movement
 *  on allocations created that month — an advance paid in January from a
 *  December allocation is January spending. */
export async function monthlyPettyCash(month: string, companyId?: string): Promise<{
  month: string;
  label: string;
  allocations: number;
  allocated: number;
  spent: number;
  balanceHeld: number;
  utilisation: number | null;
  byDay: { date: string; allocated: number; expenses: number; advances: number; spent: number }[];
}> {
  const { start, end } = monthRange(month);
  const db = getDb();
  const allocs = (await listAllocations(companyId)).filter((a) => a.allocation_date >= start && a.allocation_date <= end);
  const allocated = round2(allocs.reduce((s, a) => s + a.amount, 0));
  const byDayMap = new Map<string, { allocated: number; expenses: number; advances: number }>();
  const bump = (date: string, field: "allocated" | "expenses" | "advances", n: number) => {
    const d = byDayMap.get(date) ?? { allocated: 0, expenses: 0, advances: 0 };
    d[field] = round2(d[field] + n);
    byDayMap.set(date, d);
  };
  for (const a of allocs) bump(a.allocation_date, "allocated", a.amount);
  // In-month spending: expenses charged to any petty-cash allocation, and
  // worker advances linked to any allocation, dated inside the month.
  const companyFilter = companyId ? " AND e.company_id = ?" : "";
  const expParams: string[] = [start, end];
  if (companyId) expParams.push(companyId);
  const expRows = await db
    .prepare(`SELECT expense_date, total_amount FROM expenses e
      WHERE e.petty_cash_allocation_id IS NOT NULL AND e.expense_date >= ? AND e.expense_date <= ?${companyFilter}`)
    .all(...expParams) as { expense_date: string; total_amount: number }[];
  let expenses = 0;
  for (const r of expRows) { expenses = round2(expenses + r.total_amount); bump(r.expense_date, "expenses", r.total_amount); }
  const advCompanyFilter = companyId ? " AND a.company_id = ?" : "";
  const advParams: string[] = [start, end];
  if (companyId) advParams.push(companyId);
  const advRows = await db
    .prepare(`SELECT ea.advance_date, ea.amount FROM petty_cash_advance_links l
      JOIN employee_advances ea ON ea.id = l.advance_id
      JOIN petty_cash_allocations a ON a.id = l.allocation_id
      WHERE ea.advance_date >= ? AND ea.advance_date <= ?${advCompanyFilter}`)
    .all(...advParams) as { advance_date: string; amount: number }[];
  let advances = 0;
  for (const r of advRows) { advances = round2(advances + r.amount); bump(r.advance_date, "advances", r.amount); }
  const spent = round2(expenses + advances);
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, allocated: v.allocated, expenses: v.expenses, advances: v.advances, spent: round2(v.expenses + v.advances) }));
  return {
    month,
    label: monthLabel(month),
    allocations: allocs.length,
    allocated,
    spent,
    balanceHeld: round2(allocated - spent),
    utilisation: allocated > 0 ? round2((spent / allocated) * 100) : null,
    byDay,
  };
}

// ---------------------------------------------------------------------------
// Expense register export (spec §15) — one row per expense.
// ---------------------------------------------------------------------------

export const EXPENSE_CSV_COLUMNS = [
  "Date",
  "Category",
  "G&A Category",
  "Project",
  "Party",
  "Payment Method",
  "Tax Type",
  "Base (SAR)",
  "VAT (SAR)",
  "Total (SAR)",
  "Invoice No.",
  "Notes",
] as const;

export function expenseCsvRow(e: ExpenseRow): Record<string, unknown> {
  return {
    Date: e.expense_date,
    Category: e.category_label ?? "",
    "G&A Category": e.ga_category_label ?? "",
    Project: e.project_name ?? "Company level",
    Party: e.party ?? "",
    "Payment Method": e.payment_method_label ?? "",
    "Tax Type": e.tax_type === "VAT" ? "VAT" : "Non-VAT",
    "Base (SAR)": e.base_amount,
    "VAT (SAR)": e.vat_amount,
    "Total (SAR)": e.total_amount,
    "Invoice No.": e.invoice_no ?? "",
    Notes: e.notes ?? "",
  };
}

// ---------------------------------------------------------------------------
// Petty-cash export (spec §15) — one row per allocation with its live
// balance. Format designed in Chunk 8 (no existing format was supplied).
// ---------------------------------------------------------------------------

/** Petty-cash CSV: one row per allocation. Spent = expenses + advances
 *  drawn from the allocation; Remaining = Allocated − Spent. */
export const PETTY_CASH_CSV_COLUMNS = [
  "Allocation Date",
  "Foreman",
  "Company",
  "Project",
  "Allocated (SAR)",
  "Expenses (SAR)",
  "Advances (SAR)",
  "Spent (SAR)",
  "Remaining (SAR)",
  "Reference",
] as const;

export function pettyCashCsvRow(a: PettyCashAllocationRow & { balance: AllocationBalance }): Record<string, unknown> {
  return {
    "Allocation Date": a.allocation_date,
    Foreman: a.foreman_name,
    Company: a.company_name ?? "",
    Project: a.project_name ?? "Company level",
    "Allocated (SAR)": a.balance.allocated,
    "Expenses (SAR)": a.balance.expensesTotal,
    "Advances (SAR)": a.balance.advancesTotal,
    "Spent (SAR)": a.balance.spent,
    "Remaining (SAR)": a.balance.remaining,
    Reference: a.reference ?? "",
  };
}
