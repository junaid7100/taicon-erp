// Ledger, budgets and P&L — Chunk 7 (spec §8, §14).
// One shared module used by the ledger view, the budgets comparison and
// all three P&L reports, so the money-event / P&L math lives in exactly
// one place — no route re-implements it, and the ledger and the P&L can
// never disagree (both read listMoneyEvents).
//
// THE LEDGER IS A COMPUTED VIEW, not a table. Every money event is read
// exactly once from its owning chunk's table (see the inclusion /
// exclusion table in chunks/07-ledger-pnl.md). There is no second ledger
// table that can drift from the modules that own the money.
//
// Money events (each once):
//   OUT — expenses (Chunk 3, total_amount, incl. G&A and the inventory
//         purchase expenses — a receipt's total_cost is NEVER counted as
//         well, Chunk 5 contract)
//   OUT — payroll lines (Chunk 2, net_salary per employee per run, dated
//         at the run month-end — count the RUN's net once, not per duty)
//   OUT — vendor payments (Chunk 4, amount, payment_date)
//   OUT — company-owned idle expense (Chunk 4, from the timesheet — live
//         computation, or the generated snapshot when one exists for the
//         month, never both; INTERNAL cost, not cash, flagged isInternal)
//   OUT — worker advances (Chunk 2, amount, advance_date — the cash left
//         the allocation / the company when paid; the payroll net already
//         reflects the recovery, so this is not a double count)
//   IN  — structure claims (Chunk 6, amount, claim_date — revenue once)
//   IN  — external rental income (this chunk, amount, period start)
//   IN/OUT — manual ledger entries (this chunk, Finance-recorded income
//         or costs that come from no other module)
//
// Excluded, by design (recorded in chunks/07-ledger-pnl.md):
//   - Petty-cash allocations (not money-out; the expenses drawn from
//     them are). Vendor advances (not money-out until paid — the vendor
//     payment is the money-out event; an advance only reduces the
//     payable, Chunk 4 contract). Vendor deductions (reduce the payable;
//     the repair itself is not a separate ledger event).
//   - Inventory receipts' total_cost (same purchase as the linked
//     expense — counting both would double-count, Chunk 5 contract).
//   - Timesheet rent base (accrued rent, not cash — the vendor payment
//     is the money-out; the unpaid balance is shown as a P&L memo).
//   - Owned-equipment used-days internal cost (only the idle expense is
//     a ledger event, per the task; the full owned base is a memo).
//   - Progress entries (no money field by design, Chunk 6 core rule).
//
// Dates: every event carries its transaction date (YYYY-MM-DD). Payroll
// lines and idle-expense events are dated at the month-end of their
// month (the salary is paid / the internal cost is recognised at
// month-end). External rental income is dated at its period start.
//
// Project attribution: an event belongs to the project of its owning
// record as it stands when the ledger is built (structure, equipment,
// employee, expense), or to the company-level bucket when there is no
// project. Vendor payments have no project — they are company level.
// G&A expenses are company level by CHECK constraint (Chunk 3) and are
// NEVER attributed to a project: they are subtracted at company level
// only (spec §14.2).
import { getDb } from "./db";
import { round2, monthRange, isValidMonth, isValidDate, monthLabel } from "./payroll";
import { listExpenses } from "./finance";
import { computeTimesheet, getTimesheetSnapshotFor, listEquipment } from "./equipment";

export { round2, monthRange, isValidMonth, isValidDate, monthLabel };

export type MoneyDirection = "IN" | "OUT";

export type MoneyEventSource =
  | "Expense"
  | "Payroll"
  | "VendorPayment"
  | "IdleExpense"
  | "WorkerAdvance"
  | "StructureClaim"
  | "ExternalRentalIncome"
  | "ManualEntry";

export type MoneyEventCategoryKind =
  | "Expense"
  | "G&A"
  | "Payroll"
  | "ExternalRental"
  | "OwnedInternal"
  | "Advance"
  | "Claim"
  | "Manual"
  | "ExternalRentalIncome";

export interface MoneyEvent {
  id: string; // "<source>:<source id>" — unique across sources
  source: MoneyEventSource;
  sourceId: string;
  date: string; // YYYY-MM-DD
  companyId: string;
  companyName: string | null;
  projectId: string | null;
  projectName: string | null;
  direction: MoneyDirection;
  category: string;
  /** Master-list category id (expense category or G&A category) where
   *  one applies — this is what budgets match their actuals against. */
  categoryId: string | null;
  categoryKind: MoneyEventCategoryKind;
  isGAndA: boolean;
  /** True for the owned idle expense: an internal management cost, not
   *  cash out. It counts in money-out and in P&L costs, and is shown
   *  separately as "of which internal (non-cash)". */
  isInternal: boolean;
  /** True for expenses that are inventory purchases (linked receipt). */
  isInventoryPurchase: boolean;
  party: string | null;
  equipmentId: string | null;
  equipmentCode: string | null;
  structureId: string | null;
  structureReference: string | null;
  paymentMethodId: string | null;
  paymentMethodLabel: string | null;
  reference: string | null;
  description: string | null;
  amount: number; // SAR, always > 0 (direction carries the sign)
  enteredById: string | null;
  enteredByName: string | null;
}

export interface LedgerFilters {
  from?: string; // YYYY-MM-DD
  to?: string; // YYYY-MM-DD
  month?: string; // YYYY-MM — shorthand for from/to = the month
  companyId?: string;
  projectId?: string; // one project id, or "COMPANY_LEVEL" for project_id IS NULL
  direction?: MoneyDirection;
  categoryId?: string; // master-list category id
  category?: string; // substring match on the category label
  party?: string; // substring match
  equipmentId?: string;
  structureId?: string;
  paymentMethodId?: string;
  enteredById?: string;
}

/** "YYYY-MM" → the months between two dates, inclusive, oldest first.
 *  Capped at 120 months so an unbounded range cannot enumerate forever. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const endKey = to.slice(0, 7);
  while (`${y}-${String(m).padStart(2, "0")}` <= endKey && out.length < 120) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return out;
}

/** Months to enumerate idle-expense events for: the filter range when
 *  one is given, otherwise Jan 2026 through the current month. */
function idleMonths(filters: LedgerFilters): string[] {
  if (filters.month) return [filters.month];
  if (filters.from && filters.to) return monthsBetween(filters.from, filters.to);
  const nowMonth = new Date().toISOString().slice(0, 7);
  return monthsBetween("2026-01", nowMonth);
}

async function userNameMap(): Promise<Map<string, string>> {
  const rows = await getDb().prepare("SELECT id, full_name FROM users").all() as { id: string; full_name: string }[];
  return new Map(rows.map((r) => [r.id, r.full_name]));
}

/** The money-in / money-out view (spec §8). Every event exactly once,
 *  newest first. Filters are applied after the events are built, so the
 *  same list feeds the ledger page, the monthly view, budgets and P&L. */
export async function listMoneyEvents(filters: LedgerFilters = {}): Promise<MoneyEvent[]> {
  const db = getDb();
  const names = await userNameMap();
  const { start, end } = filters.month
    ? monthRange(filters.month)
    : { start: filters.from ?? "", end: filters.to ?? "" };
  const from = filters.month ? start : filters.from;
  const to = filters.month ? end : filters.to;
  const events: MoneyEvent[] = [];

  const inRange = (d: string) => (!from || d >= from) && (!to || d <= to);
  const matchCompany = (companyId: string) => !filters.companyId || companyId === filters.companyId;
  const matchProject = (projectId: string | null) => {
    if (!filters.projectId) return true;
    if (filters.projectId === "COMPANY_LEVEL") return projectId === null;
    return projectId === filters.projectId;
  };

  // --- 1. Expenses (Chunk 3): project expenses, direct payments, G&A,
  // and the inventory purchase expenses (linked receipts). One row =
  // one money-out event at total_amount (base + VAT as stored).
  const inventoryExpenseIds = new Set(
    ((await db.prepare("SELECT expense_id FROM inventory_receipts WHERE expense_id IS NOT NULL").all()) as { expense_id: string }[]).map(
      (r) => r.expense_id
    )
  );
  for (const e of await listExpenses({ companyId: filters.companyId })) {
    if (!inRange(e.expense_date)) continue;
    if (!matchProject(e.project_id)) continue;
    events.push({
      id: `expense:${e.id}`,
      source: "Expense",
      sourceId: e.id,
      date: e.expense_date,
      companyId: e.company_id,
      companyName: e.company_name,
      projectId: e.project_id,
      projectName: e.project_name,
      direction: "OUT",
      category: e.is_g_and_a === 1 ? (e.ga_category_label ?? "Company G&A") : (e.category_label ?? "Expense"),
      categoryId: e.is_g_and_a === 1 ? e.ga_category_id : e.category_id,
      categoryKind: e.is_g_and_a === 1 ? "G&A" : "Expense",
      isGAndA: e.is_g_and_a === 1,
      isInternal: false,
      isInventoryPurchase: inventoryExpenseIds.has(e.id),
      party: e.party,
      equipmentId: null,
      equipmentCode: null,
      structureId: null,
      structureReference: null,
      paymentMethodId: e.payment_method_id,
      paymentMethodLabel: e.payment_method_label,
      reference: e.invoice_no,
      description: e.notes,
      amount: round2(e.total_amount),
      enteredById: e.created_by_id,
      enteredByName: e.created_by_id ? (names.get(e.created_by_id) ?? null) : null,
    });
  }

  // --- 2. Payroll lines (Chunk 2): the RUN's net salary, once per
  // employee per run, dated at the run month-end. The net already
  // reflects absence, duties, advance recovery and deductions — no
  // per-duty or per-advance event is added here.
  const payrollRows = await db
    .prepare(
      `SELECT l.*, r.company_id AS company_id, r.month AS run_month, r.year AS run_year,
         r.created_by_id AS run_created_by_id, e.full_name AS employee_name,
         e.project_id AS employee_project_id, p.name AS project_name, c.name AS company_name
       FROM payroll_lines l
       JOIN payroll_runs r ON r.id = l.run_id
       JOIN employees e ON e.id = l.employee_id
       LEFT JOIN projects p ON p.id = e.project_id
       LEFT JOIN companies c ON c.id = r.company_id`
    )
    .all() as Record<string, unknown>[];
  for (const l of payrollRows) {
    const month = `${l.run_year}-${String(l.run_month as number).padStart(2, "0")}`;
    const date = monthRange(month).end;
    if (!inRange(date)) continue;
    if (!matchCompany(String(l.company_id))) continue;
    const projectId = (l.employee_project_id as string | null) ?? null;
    if (!matchProject(projectId)) continue;
    events.push({
      id: `payroll:${l.run_id}:${l.employee_id}`,
      source: "Payroll",
      sourceId: String(l.run_id),
      date,
      companyId: String(l.company_id),
      companyName: (l.company_name as string | null) ?? null,
      projectId,
      projectName: (l.project_name as string | null) ?? null,
      direction: "OUT",
      category: "Payroll — net salary",
      categoryId: null,
      categoryKind: "Payroll",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: (l.employee_name as string | null) ?? null,
      equipmentId: null,
      equipmentCode: null,
      structureId: null,
      structureReference: null,
      paymentMethodId: null,
      paymentMethodLabel: null,
      reference: `Payroll ${monthLabel(month)}`,
      description: `Net salary, ${monthLabel(month)}`,
      amount: round2(Number(l.net_salary ?? 0)),
      enteredById: (l.run_created_by_id as string | null) ?? null,
      enteredByName: l.run_created_by_id ? (names.get(String(l.run_created_by_id)) ?? null) : null,
    });
  }

  // --- 3. Vendor payments (Chunk 4): cash paid to a vendor for a rent
  // month, dated at payment_date. Company level (no project). The gross
  // rent is NOT also counted — the payment is the money-out event for
  // the rent, and the vendor account is the reconciliation view of the
  // same rent (Chunk 4 contract).
  const paymentRows = await db
    .prepare(
      `SELECT p.*, v.name AS vendor_name, v.company_id AS company_id, c.name AS company_name,
         m.label AS payment_method_label, u.full_name AS entered_by_name
       FROM vendor_payments p
       JOIN vendors v ON v.id = p.vendor_id
       LEFT JOIN companies c ON c.id = v.company_id
       LEFT JOIN master_list_values m ON m.id = p.payment_method_id
       LEFT JOIN users u ON u.id = p.created_by_id`
    )
    .all() as Record<string, unknown>[];
  for (const p of paymentRows) {
    const date = String(p.payment_date);
    if (!inRange(date)) continue;
    if (!matchCompany(String(p.company_id))) continue;
    if (!matchProject(null)) continue;
    events.push({
      id: `vendor-payment:${p.id}`,
      source: "VendorPayment",
      sourceId: String(p.id),
      date,
      companyId: String(p.company_id),
      companyName: (p.company_name as string | null) ?? null,
      projectId: null,
      projectName: null,
      direction: "OUT",
      category: "External rental — vendor payment",
      categoryId: null,
      categoryKind: "ExternalRental",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: (p.vendor_name as string | null) ?? null,
      equipmentId: null,
      equipmentCode: null,
      structureId: null,
      structureReference: null,
      paymentMethodId: (p.payment_method_id as string | null) ?? null,
      paymentMethodLabel: (p.payment_method_label as string | null) ?? null,
      reference: (p.reference as string | null) ?? null,
      description: `Rent payment for ${monthLabel(String(p.month))}`,
      amount: round2(Number(p.amount ?? 0)),
      enteredById: (p.created_by_id as string | null) ?? null,
      enteredByName: (p.entered_by_name as string | null) ?? null,
    });
  }

  // --- 4. Company-owned idle expense (Chunk 4, spec §11): internal
  // cost from the timesheet, dated at the month-end. Prefer the
  // generated snapshot when one exists for the month, else the live
  // computation — never both. Only months with idle expense > 0 produce
  // an event. Never read from expenses (it is not there, by design).
  for (const eq of await listEquipment({ ownership: "COMPANY_OWNED" })) {
    if (filters.equipmentId && eq.id !== filters.equipmentId) continue;
    if (!matchCompany(eq.company_id)) continue;
    if (!matchProject(eq.project_id)) continue;
    for (const month of idleMonths(filters)) {
      const t = await getTimesheetSnapshotFor(eq.id, month) ?? await computeTimesheet(eq.id, month);
      if (!t.idleExpense || t.idleExpense <= 0) continue;
      const date = monthRange(month).end;
      if (!inRange(date)) continue;
      events.push({
        id: `idle:${eq.id}:${month}`,
        source: "IdleExpense",
        sourceId: eq.id,
        date,
        companyId: eq.company_id,
        companyName: eq.company_name,
        projectId: eq.project_id,
        projectName: eq.project_name,
        direction: "OUT",
        category: "Company-owned idle expense (internal)",
        categoryId: null,
        categoryKind: "OwnedInternal",
        isGAndA: false,
        isInternal: true,
        isInventoryPurchase: false,
        party: null,
        equipmentId: eq.id,
        equipmentCode: eq.equipment_code,
        structureId: null,
        structureReference: null,
        paymentMethodId: null,
        paymentMethodLabel: null,
        reference: `Idle ${monthLabel(month)}`,
        description: `${t.idleDays} idle days × SAR ${t.dailyInternalCost ?? 0}/day, ${monthLabel(month)}`,
        amount: round2(t.idleExpense),
        enteredById: null,
        enteredByName: "System (computed)",
      });
    }
  }

  // --- 5. Worker advances (Chunk 2, spec §7.4): cash paid to an
  // employee, dated at advance_date. The payroll net already reflects
  // the recovery, so the advance is counted once here and never again
  // as a recovery event (Chunk 3 contract decision).
  const advanceRows = await db
    .prepare(
      `SELECT a.*, e.full_name AS employee_name, e.company_id AS company_id,
         e.project_id AS employee_project_id, p.name AS project_name, c.name AS company_name,
         pc.foreman_name AS petty_cash_foreman, u.full_name AS entered_by_name
       FROM employee_advances a
       JOIN employees e ON e.id = a.employee_id
       LEFT JOIN projects p ON p.id = e.project_id
       LEFT JOIN companies c ON c.id = e.company_id
       LEFT JOIN users u ON u.id = a.created_by_id
       LEFT JOIN petty_cash_advance_links l ON l.advance_id = a.id
       LEFT JOIN petty_cash_allocations pc ON pc.id = l.allocation_id`
    )
    .all() as Record<string, unknown>[];
  for (const a of advanceRows) {
    const date = String(a.advance_date);
    if (!inRange(date)) continue;
    if (!matchCompany(String(a.company_id))) continue;
    const projectId = (a.employee_project_id as string | null) ?? null;
    if (!matchProject(projectId)) continue;
    events.push({
      id: `advance:${a.id}`,
      source: "WorkerAdvance",
      sourceId: String(a.id),
      date,
      companyId: String(a.company_id),
      companyName: (a.company_name as string | null) ?? null,
      projectId,
      projectName: (a.project_name as string | null) ?? null,
      direction: "OUT",
      category: "Worker advance",
      categoryId: null,
      categoryKind: "Advance",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: (a.employee_name as string | null) ?? null,
      equipmentId: null,
      equipmentCode: null,
      structureId: null,
      structureReference: null,
      paymentMethodId: null,
      paymentMethodLabel: null,
      reference: (a.reference as string | null) ?? null,
      description: a.petty_cash_foreman
        ? `Advance paid from petty cash (foreman ${(a.petty_cash_foreman as string)})`
        : "Advance paid to employee",
      amount: round2(Number(a.amount ?? 0)),
      enteredById: (a.created_by_id as string | null) ?? null,
      enteredByName: (a.entered_by_name as string | null) ?? null,
    });
  }

  // --- 6. Structure claims (Chunk 6, spec §13): payment received =
  // PROJECT REVENUE, counted once, dated at claim_date. Never derived
  // from progress, and never changes progress (core rule).
  const claimRows = await db
    .prepare(
      `SELECT cl.*, s.company_id AS company_id, s.project_id AS project_id,
         s.reference AS structure_reference, p.name AS project_name, c.name AS company_name,
         mv.label AS component_label, u.full_name AS entered_by_name
       FROM structure_claims cl
       JOIN structures s ON s.id = cl.structure_id
       LEFT JOIN projects p ON p.id = s.project_id
       LEFT JOIN companies c ON c.id = s.company_id
       LEFT JOIN master_list_values mv ON mv.id = cl.component_id
       LEFT JOIN users u ON u.id = cl.created_by_id`
    )
    .all() as Record<string, unknown>[];
  for (const cl of claimRows) {
    const date = String(cl.claim_date);
    if (!inRange(date)) continue;
    if (!matchCompany(String(cl.company_id))) continue;
    const projectId = (cl.project_id as string | null) ?? null;
    if (!matchProject(projectId)) continue;
    if (filters.structureId && String(cl.structure_id) !== filters.structureId) continue;
    events.push({
      id: `claim:${cl.id}`,
      source: "StructureClaim",
      sourceId: String(cl.id),
      date,
      companyId: String(cl.company_id),
      companyName: (cl.company_name as string | null) ?? null,
      projectId,
      projectName: (cl.project_name as string | null) ?? null,
      direction: "IN",
      category: "Structure claim",
      categoryId: null,
      categoryKind: "Claim",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: null,
      equipmentId: null,
      equipmentCode: null,
      structureId: String(cl.structure_id),
      structureReference: (cl.structure_reference as string | null) ?? null,
      paymentMethodId: null,
      paymentMethodLabel: null,
      reference: (cl.reference as string | null) ?? null,
      description: cl.component_label
        ? `Payment received for ${cl.component_label}`
        : (cl.description as string | null) ?? "Payment received",
      amount: round2(Number(cl.amount ?? 0)),
      enteredById: (cl.created_by_id as string | null) ?? null,
      enteredByName: (cl.entered_by_name as string | null) ?? null,
    });
  }

  // --- 7. External rental income (this chunk, spec §11): money in for
  // renting a company asset out externally, dated at the period start.
  const extRows = await db
    .prepare(
      `SELECT r.*, e.equipment_code AS equipment_code, e.company_id AS company_id,
         e.project_id AS project_id, p.name AS project_name, c.name AS company_name,
         m.label AS payment_method_label, u.full_name AS entered_by_name
       FROM external_rental_income r
       JOIN equipment e ON e.id = r.equipment_id
       LEFT JOIN projects p ON p.id = e.project_id
       LEFT JOIN companies c ON c.id = e.company_id
       LEFT JOIN master_list_values m ON m.id = r.payment_method_id
       LEFT JOIN users u ON u.id = r.created_by_id`
    )
    .all() as Record<string, unknown>[];
  for (const r of extRows) {
    const date = String(r.rental_from);
    if (!inRange(date)) continue;
    if (!matchCompany(String(r.company_id))) continue;
    const projectId = (r.project_id as string | null) ?? null;
    if (!matchProject(projectId)) continue;
    if (filters.equipmentId && String(r.equipment_id) !== filters.equipmentId) continue;
    events.push({
      id: `external-rental:${r.id}`,
      source: "ExternalRentalIncome",
      sourceId: String(r.id),
      date,
      companyId: String(r.company_id),
      companyName: (r.company_name as string | null) ?? null,
      projectId,
      projectName: (r.project_name as string | null) ?? null,
      direction: "IN",
      category: "External rental income",
      categoryId: null,
      categoryKind: "ExternalRentalIncome",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: (r.renter as string | null) ?? null,
      equipmentId: String(r.equipment_id),
      equipmentCode: (r.equipment_code as string | null) ?? null,
      structureId: null,
      structureReference: null,
      paymentMethodId: (r.payment_method_id as string | null) ?? null,
      paymentMethodLabel: (r.payment_method_label as string | null) ?? null,
      reference: (r.reference as string | null) ?? null,
      description: `External rental ${String(r.rental_from)} – ${String(r.rental_to)}`,
      amount: round2(Number(r.amount ?? 0)),
      enteredById: (r.created_by_id as string | null) ?? null,
      enteredByName: (r.entered_by_name as string | null) ?? null,
    });
  }

  // --- 8. Manual ledger entries (this chunk): Finance-recorded
  // money-in / money-out that comes from no other module. Clearly
  // marked as manual (source ManualEntry).
  const manualRows = await db
    .prepare(
      `SELECT m.*, p.name AS project_name, c.name AS company_name,
         pm.label AS payment_method_label, u.full_name AS entered_by_name
       FROM manual_ledger_entries m
       LEFT JOIN projects p ON p.id = m.project_id
       LEFT JOIN companies c ON c.id = m.company_id
       LEFT JOIN master_list_values pm ON pm.id = m.payment_method_id
       LEFT JOIN users u ON u.id = m.created_by_id`
    )
    .all() as Record<string, unknown>[];
  for (const m of manualRows) {
    const date = String(m.entry_date);
    if (!inRange(date)) continue;
    if (!matchCompany(String(m.company_id))) continue;
    const projectId = (m.project_id as string | null) ?? null;
    if (!matchProject(projectId)) continue;
    events.push({
      id: `manual:${m.id}`,
      source: "ManualEntry",
      sourceId: String(m.id),
      date,
      companyId: String(m.company_id),
      companyName: (m.company_name as string | null) ?? null,
      projectId,
      projectName: (m.project_name as string | null) ?? null,
      direction: (m.direction as MoneyDirection) ?? "OUT",
      category: String(m.category),
      categoryId: null,
      categoryKind: "Manual",
      isGAndA: false,
      isInternal: false,
      isInventoryPurchase: false,
      party: (m.party as string | null) ?? null,
      equipmentId: null,
      equipmentCode: null,
      structureId: null,
      structureReference: null,
      paymentMethodId: (m.payment_method_id as string | null) ?? null,
      paymentMethodLabel: (m.payment_method_label as string | null) ?? null,
      reference: (m.reference as string | null) ?? null,
      description: (m.notes as string | null) ?? null,
      amount: round2(Number(m.amount ?? 0)),
      enteredById: (m.created_by_id as string | null) ?? null,
      enteredByName: (m.entered_by_name as string | null) ?? null,
    });
  }

  // --- Remaining filters (applied to every source the same way). ---
  let out = events;
  if (filters.direction) out = out.filter((e) => e.direction === filters.direction);
  if (filters.categoryId) out = out.filter((e) => e.categoryId === filters.categoryId);
  if (filters.category) {
    const needle = filters.category.toLowerCase();
    out = out.filter((e) => e.category.toLowerCase().includes(needle));
  }
  if (filters.party) {
    const needle = filters.party.toLowerCase();
    out = out.filter((e) => (e.party ?? "").toLowerCase().includes(needle));
  }
  if (filters.equipmentId) out = out.filter((e) => e.equipmentId === filters.equipmentId);
  if (filters.structureId) out = out.filter((e) => e.structureId === filters.structureId);
  if (filters.paymentMethodId) out = out.filter((e) => e.paymentMethodId === filters.paymentMethodId);
  if (filters.enteredById) out = out.filter((e) => e.enteredById === filters.enteredById);
  out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? -1 : 1));
  return out;
}

export interface LedgerSummary {
  moneyIn: number;
  moneyOut: number;
  net: number;
  count: number;
  moneyInCount: number;
  moneyOutCount: number;
  /** Money-out that is an internal (non-cash) cost — the owned idle expense. */
  internalOut: number;
  /** Money-out that is cash (moneyOut − internalOut). */
  cashOut: number;
}

export function ledgerSummary(events: MoneyEvent[]): LedgerSummary {
  let moneyIn = 0, moneyOut = 0, moneyInCount = 0, moneyOutCount = 0, internalOut = 0;
  for (const e of events) {
    if (e.direction === "IN") { moneyIn = round2(moneyIn + e.amount); moneyInCount += 1; }
    else {
      moneyOut = round2(moneyOut + e.amount);
      moneyOutCount += 1;
      if (e.isInternal) internalOut = round2(internalOut + e.amount);
    }
  }
  return {
    moneyIn,
    moneyOut,
    net: round2(moneyIn - moneyOut),
    count: events.length,
    moneyInCount,
    moneyOutCount,
    internalOut,
    cashOut: round2(moneyOut - internalOut),
  };
}

/** Monthly ledger view (live monthly pattern): the month's events, the
 *  summary, and the per-day money-in / money-out breakdown. */
export async function monthlyLedger(month: string, filters: Omit<LedgerFilters, "month" | "from" | "to"> = {}): Promise<{
  month: string;
  label: string;
  events: MoneyEvent[];
  summary: LedgerSummary;
  byDay: { date: string; moneyIn: number; moneyOut: number; net: number; count: number }[];
}> {
  const events = await listMoneyEvents({ ...filters, month });
  const byDayMap = new Map<string, { moneyIn: number; moneyOut: number; count: number }>();
  for (const e of events) {
    const d = byDayMap.get(e.date) ?? { moneyIn: 0, moneyOut: 0, count: 0 };
    if (e.direction === "IN") d.moneyIn = round2(d.moneyIn + e.amount);
    else d.moneyOut = round2(d.moneyOut + e.amount);
    d.count += 1;
    byDayMap.set(e.date, d);
  }
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, moneyIn: v.moneyIn, moneyOut: v.moneyOut, net: round2(v.moneyIn - v.moneyOut), count: v.count }));
  return { month, label: monthLabel(month), events, summary: ledgerSummary(events), byDay };
}

// ---------------------------------------------------------------------------
// Budgets (spec §14 — the Budgets page compares these against ledger actuals)
// ---------------------------------------------------------------------------

export interface BudgetRow {
  id: string;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  category_id: string;
  category_label: string | null;
  category_type: string | null;
  month: string;
  amount: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const BUDGET_SELECT = `
  b.*, c.name AS company_name, p.name AS project_name,
  mv.label AS category_label, mv.type AS category_type
  FROM budgets b
  LEFT JOIN companies c ON c.id = b.company_id
  LEFT JOIN projects p ON p.id = b.project_id
  LEFT JOIN master_list_values mv ON mv.id = b.category_id
`;

export async function getBudget(id: string): Promise<BudgetRow | undefined> {
  return await getDb().prepare(`SELECT ${BUDGET_SELECT} WHERE b.id = ?`).get(id) as unknown as BudgetRow | undefined;
}

export async function listBudgets(filters: { companyId?: string; projectId?: string; month?: string; categoryId?: string } = {}): Promise<BudgetRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("b.company_id = ?"); params.push(filters.companyId); }
  if (filters.projectId) { where.push("b.project_id = ?"); params.push(filters.projectId); }
  if (filters.month) { where.push("b.month = ?"); params.push(filters.month); }
  if (filters.categoryId) { where.push("b.category_id = ?"); params.push(filters.categoryId); }
  const sql = `SELECT ${BUDGET_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY b.month DESC, b.company_id, mv.label`;
  return await db.prepare(sql).all(...params) as unknown as BudgetRow[];
}

export interface BudgetComparisonRow extends BudgetRow {
  actual: number;
  variance: number; // budget − actual (positive = under budget)
  utilisation: number | null; // actual ÷ budget × 100 (null when budget is 0)
  overBudget: boolean;
}

/** Budget vs actual for one month. Actuals come from the ledger view
 *  (money-out events whose category id matches the budget's category).
 *  A company-level budget covers the whole company; a project budget
 *  covers only that project. */
export async function budgetVsActual(
  month: string,
  filters: { companyId?: string; projectId?: string } = {}
): Promise<{
  month: string;
  label: string;
  rows: BudgetComparisonRow[];
  totals: { budget: number; actual: number; variance: number };
}> {
  const { start, end } = monthRange(month);
  const budgets = await listBudgets({ companyId: filters.companyId, projectId: filters.projectId, month });
  const events = await listMoneyEvents({ companyId: filters.companyId, from: start, to: end, direction: "OUT" });
  const rows: BudgetComparisonRow[] = budgets.map((b) => {
    const actual = round2(
      events
        .filter((e) => e.categoryId === b.category_id && (b.project_id ? e.projectId === b.project_id : true))
        .reduce((s, e) => s + e.amount, 0)
    );
    return {
      ...b,
      actual,
      variance: round2(b.amount - actual),
      utilisation: b.amount > 0 ? round2((actual / b.amount) * 100) : null,
      overBudget: actual > b.amount,
    };
  });
  const totals = {
    budget: round2(rows.reduce((s, r) => s + r.amount, 0)),
    actual: round2(rows.reduce((s, r) => s + r.actual, 0)),
    variance: round2(rows.reduce((s, r) => s + r.variance, 0)),
  };
  return { month, label: monthLabel(month), rows, totals };
}

// ---------------------------------------------------------------------------
// P&L (spec §14) — built from the same ledger view, so P&L and ledger
// can never disagree. G&A is never a project cost: it is subtracted at
// company level only (§14.2).
// ---------------------------------------------------------------------------

export interface PnlCostBreakdown {
  payroll: number;
  externalRental: number;
  ownedInternalCost: number;
  pettyCash: number;
  direct: number;
  inventory: number;
  manualOther: number;
  total: number;
}

export interface PnlRevenueBreakdown {
  claims: number;
  externalRentalIncome: number;
  manualOther: number;
  total: number;
}

export interface ProjectPnlRow {
  projectId: string | null;
  projectName: string;
  companyId: string;
  companyName: string | null;
  revenue: PnlRevenueBreakdown;
  costs: PnlCostBreakdown;
  result: number;
}

export interface PnlMemos {
  /** Gross non-VAT rent incurred (timesheets) for the period. */
  rentAccrued: number;
  /** Vendor payments made in the period (the ledger's external rental). */
  rentPaid: number;
  /** Accrued rent not yet paid (accrued − paid). */
  rentUnpaid: number;
  /** Full owned-equipment internal base for the period (used + idle). */
  ownedBaseTotal: number;
  /** Of which idle expense — the part counted in costs (ledger event). */
  ownedIdleCounted: number;
  /** Vendor deductions applied against rent months in the period. */
  deductionsApplied: number;
  /** Vendor advances still outstanding (paid, not yet applied). */
  advancesOutstanding: number;
}

function emptyCosts(): PnlCostBreakdown {
  return { payroll: 0, externalRental: 0, ownedInternalCost: 0, pettyCash: 0, direct: 0, inventory: 0, manualOther: 0, total: 0 };
}

function emptyRevenue(): PnlRevenueBreakdown {
  return { claims: 0, externalRentalIncome: 0, manualOther: 0, total: 0 };
}

/** Memos that explain why P&L costs differ from gross rent / full
 *  internal cost: accrued-but-unpaid rent, the owned used-days cost
 *  that is not a ledger event, deductions applied and advances
 *  outstanding. Memos are information only — they never enter the
 *  totals. */
export async function pnlMemos(filters: { from?: string; to?: string; month?: string; companyId?: string }): Promise<PnlMemos> {
  const db = getDb();
  const { start, end } = filters.month
    ? monthRange(filters.month)
    : { start: filters.from ?? "2026-01-01", end: filters.to ?? new Date().toISOString().slice(0, 10) };
  const months = monthsBetween(start, end);
  let rentAccrued = 0, ownedBaseTotal = 0, ownedIdleCounted = 0;
  for (const eq of await listEquipment({ companyId: filters.companyId })) {
    for (const month of months) {
      const t = await getTimesheetSnapshotFor(eq.id, month) ?? await computeTimesheet(eq.id, month);
      if (eq.ownership === "RENTAL") rentAccrued = round2(rentAccrued + t.baseAmount);
      else {
        ownedBaseTotal = round2(ownedBaseTotal + t.baseAmount);
        ownedIdleCounted = round2(ownedIdleCounted + t.idleExpense);
      }
    }
  }
  const events = await listMoneyEvents({ companyId: filters.companyId, from: start, to: end });
  const rentPaid = round2(events.filter((e) => e.source === "VendorPayment").reduce((s, e) => s + e.amount, 0));
  const ded = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM vendor_deduction_applications WHERE month >= ? AND month <= ?")
    .get(start.slice(0, 7), end.slice(0, 7)) as { total: number };
  const adv = await db
    .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM vendor_advances WHERE advance_date <= ? AND applied_in_month IS NULL")
    .get(end) as { total: number };
  return {
    rentAccrued,
    rentPaid,
    rentUnpaid: round2(rentAccrued - rentPaid),
    ownedBaseTotal,
    ownedIdleCounted,
    deductionsApplied: round2(ded.total),
    advancesOutstanding: round2(adv.total),
  };
}

/** Project P&L (spec §14.1): Project Profit/Loss = Project Revenue −
 *  Project Costs. One row per project, plus a "Company level" row for
 *  events with no project. G&A is reported separately (gandaTotal) and
 *  never enters a project row. */
export async function projectPnl(filters: LedgerFilters = {}): Promise<{
  from: string | null;
  to: string | null;
  projects: ProjectPnlRow[];
  totals: { revenue: number; costs: number; result: number };
  gandaTotal: number;
  memos: PnlMemos;
}> {
  const events = await listMoneyEvents(filters);
  const byProject = new Map<string, ProjectPnlRow>();
  const keyFor = (e: MoneyEvent) => `${e.companyId}|${e.projectId ?? ""}`;
  const rowFor = (e: MoneyEvent): ProjectPnlRow => {
    const key = keyFor(e);
    let row = byProject.get(key);
    if (!row) {
      row = {
        projectId: e.projectId,
        projectName: e.projectName ?? "Company level",
        companyId: e.companyId,
        companyName: e.companyName,
        revenue: emptyRevenue(),
        costs: emptyCosts(),
        result: 0,
      };
      byProject.set(key, row);
    }
    return row;
  };
  let gandaTotal = 0;
  for (const e of events) {
    // G&A is company level only — never a project cost (§14.2).
    if (e.isGAndA) { gandaTotal = round2(gandaTotal + e.amount); continue; }
    const row = rowFor(e);
    if (e.direction === "IN") {
      if (e.source === "StructureClaim") row.revenue.claims = round2(row.revenue.claims + e.amount);
      else if (e.source === "ExternalRentalIncome") row.revenue.externalRentalIncome = round2(row.revenue.externalRentalIncome + e.amount);
      else row.revenue.manualOther = round2(row.revenue.manualOther + e.amount);
      row.revenue.total = round2(row.revenue.total + e.amount);
    } else {
      if (e.source === "Payroll") row.costs.payroll = round2(row.costs.payroll + e.amount);
      else if (e.source === "VendorPayment") row.costs.externalRental = round2(row.costs.externalRental + e.amount);
      else if (e.source === "IdleExpense") row.costs.ownedInternalCost = round2(row.costs.ownedInternalCost + e.amount);
      else if (e.source === "WorkerAdvance") row.costs.manualOther = round2(row.costs.manualOther + e.amount);
      else if (e.source === "ManualEntry") row.costs.manualOther = round2(row.costs.manualOther + e.amount);
      else if (e.source === "Expense") {
        if (e.paymentMethodLabel === "Petty Cash") row.costs.pettyCash = round2(row.costs.pettyCash + e.amount);
        else if (e.isInventoryPurchase) row.costs.inventory = round2(row.costs.inventory + e.amount);
        else row.costs.direct = round2(row.costs.direct + e.amount);
      }
      row.costs.total = round2(row.costs.total + e.amount);
    }
  }
  const projects = [...byProject.values()].map((r) => ({ ...r, result: round2(r.revenue.total - r.costs.total) }));
  projects.sort((a, b) => (a.companyName ?? "").localeCompare(b.companyName ?? "") || a.projectName.localeCompare(b.projectName));
  const totals = {
    revenue: round2(projects.reduce((s, r) => s + r.revenue.total, 0)),
    costs: round2(projects.reduce((s, r) => s + r.costs.total, 0)),
    result: round2(projects.reduce((s, r) => s + r.result, 0)),
  };
  return {
    from: filters.from ?? (filters.month ? monthRange(filters.month).start : null),
    to: filters.to ?? (filters.month ? monthRange(filters.month).end : null),
    projects,
    totals,
    gandaTotal,
    memos: await pnlMemos(filters),
  };
}

export interface CompanyPnlRow {
  companyId: string;
  companyName: string;
  projects: ProjectPnlRow[];
  revenue: number;
  costs: number;
  projectResult: number;
  ganda: number;
  result: number;
}

/** Company P&L (spec §14.2): Sum of that company's Project P&L −
 *  Company G&A. One row per company in the database. */
export async function companyPnl(filters: LedgerFilters = {}): Promise<{
  from: string | null;
  to: string | null;
  companies: CompanyPnlRow[];
  totals: { revenue: number; costs: number; projectResult: number; ganda: number; result: number };
}> {
  const db = getDb();
  const { projects, totals, gandaTotal, from, to } = await projectPnl(filters);
  const companies = await Promise.all(((await db.prepare("SELECT id, name FROM companies ORDER BY name").all()) as { id: string; name: string }[])
    .filter((c) => !filters.companyId || c.id === filters.companyId)
    .map(async (c) => {
      const rows = projects.filter((p) => p.companyId === c.id);
      const revenue = round2(rows.reduce((s, r) => s + r.revenue.total, 0));
      const costs = round2(rows.reduce((s, r) => s + r.costs.total, 0));
      const projectResult = round2(rows.reduce((s, r) => s + r.result, 0));
      const ganda = round2(
        (await listMoneyEvents({ ...filters, companyId: c.id })).filter((e) => e.isGAndA).reduce((s, e) => s + e.amount, 0)
      );
      return { companyId: c.id, companyName: c.name, projects: rows, revenue, costs, projectResult, ganda, result: round2(projectResult - ganda) };
    }));
  return {
    from,
    to,
    companies,
    totals: {
      revenue: totals.revenue,
      costs: totals.costs,
      projectResult: totals.result,
      ganda: gandaTotal,
      result: round2(totals.result - gandaTotal),
    },
  };
}

/** Companies named in the spec (§4) that are not seeded yet. They appear
 *  in the consolidated roll-up as zero rows with hasData false — the
 *  roll-up never invents transactions for them. */
export const UNSEEDED_COMPANIES = ["BTIC", "Island"] as const;

export interface ConsolidatedRow {
  companyId: string | null;
  companyName: string;
  hasData: boolean;
  revenue: number;
  costs: number;
  ganda: number;
  result: number;
}

/** Consolidated P&L (spec §14.3): a management roll-up of the companies,
 *  never a merger of the legal entities. Each company's result is its
 *  own; the total is the sum of the company results. */
export async function consolidatedPnl(filters: LedgerFilters = {}): Promise<{
  from: string | null;
  to: string | null;
  companies: ConsolidatedRow[];
  totals: { revenue: number; costs: number; ganda: number; result: number };
}> {
  const { companies, totals, from, to } = await companyPnl(filters);
  const rows: ConsolidatedRow[] = companies.map((c) => ({
    companyId: c.companyId,
    companyName: c.companyName,
    hasData: true,
    revenue: c.revenue,
    costs: c.costs,
    ganda: c.ganda,
    result: c.result,
  }));
  const existingNames = new Set(rows.map((r) => r.companyName));
  for (const name of UNSEEDED_COMPANIES) {
    if (!existingNames.has(name)) {
      rows.push({ companyId: null, companyName: name, hasData: false, revenue: 0, costs: 0, ganda: 0, result: 0 });
    }
  }
  rows.sort((a, b) => a.companyName.localeCompare(b.companyName));
  return { from, to, companies: rows, totals };
}

// ---------------------------------------------------------------------------
// Exports — CSV formats (designed in this chunk; no existing format was
// supplied, spec §15). Money in SAR.
// ---------------------------------------------------------------------------

export const LEDGER_CSV_COLUMNS = [
  "Date",
  "Direction",
  "Category",
  "Company",
  "Project",
  "Party",
  "Equipment",
  "Structure",
  "Payment Method",
  "Reference",
  "Money In (SAR)",
  "Money Out (SAR)",
  "Entered By",
  "Source",
] as const;

export function ledgerCsvRow(e: MoneyEvent): Record<string, unknown> {
  return {
    Date: e.date,
    Direction: e.direction === "IN" ? "Money In" : "Money Out",
    Category: e.category,
    Company: e.companyName ?? "",
    Project: e.projectName ?? "Company level",
    Party: e.party ?? "",
    Equipment: e.equipmentCode ?? "",
    Structure: e.structureReference ?? "",
    "Payment Method": e.paymentMethodLabel ?? "",
    Reference: e.reference ?? "",
    "Money In (SAR)": e.direction === "IN" ? e.amount : "",
    "Money Out (SAR)": e.direction === "OUT" ? e.amount : "",
    "Entered By": e.enteredByName ?? "",
    Source: e.source === "ManualEntry" ? "Manual entry" : e.source,
  };
}

export const PROJECT_PNL_CSV_COLUMNS = [
  "Project",
  "Company",
  "Revenue — Claims (SAR)",
  "Revenue — External Rental (SAR)",
  "Revenue — Other (SAR)",
  "Revenue (SAR)",
  "Payroll (SAR)",
  "External Rental (SAR)",
  "Company-Owned Internal Cost (SAR)",
  "Petty-Cash Expenses (SAR)",
  "Direct Expenses (SAR)",
  "Inventory Purchases (SAR)",
  "Other Costs (SAR)",
  "Total Costs (SAR)",
  "Result (SAR)",
] as const;

export function projectPnlCsvRow(r: ProjectPnlRow): Record<string, unknown> {
  return {
    Project: r.projectName,
    Company: r.companyName ?? "",
    "Revenue — Claims (SAR)": r.revenue.claims,
    "Revenue — External Rental (SAR)": r.revenue.externalRentalIncome,
    "Revenue — Other (SAR)": r.revenue.manualOther,
    "Revenue (SAR)": r.revenue.total,
    "Payroll (SAR)": r.costs.payroll,
    "External Rental (SAR)": r.costs.externalRental,
    "Company-Owned Internal Cost (SAR)": r.costs.ownedInternalCost,
    "Petty-Cash Expenses (SAR)": r.costs.pettyCash,
    "Direct Expenses (SAR)": r.costs.direct,
    "Inventory Purchases (SAR)": r.costs.inventory,
    "Other Costs (SAR)": r.costs.manualOther,
    "Total Costs (SAR)": r.costs.total,
    "Result (SAR)": r.result,
  };
}

export const COMPANY_PNL_CSV_COLUMNS = [
  "Company",
  "Revenue (SAR)",
  "Total Costs (SAR)",
  "Project Result (SAR)",
  "G&A (SAR)",
  "Result (SAR)",
] as const;

export function companyPnlCsvRow(r: CompanyPnlRow): Record<string, unknown> {
  return {
    Company: r.companyName,
    "Revenue (SAR)": r.revenue,
    "Total Costs (SAR)": r.costs,
    "Project Result (SAR)": r.projectResult,
    "G&A (SAR)": r.ganda,
    "Result (SAR)": r.result,
  };
}

export const CONSOLIDATED_CSV_COLUMNS = ["Company", "Revenue (SAR)", "Costs (SAR)", "G&A (SAR)", "Result (SAR)"] as const;

export function consolidatedCsvRow(r: ConsolidatedRow): Record<string, unknown> {
  return {
    Company: r.hasData ? r.companyName : `${r.companyName} (no data — not set up yet)`,
    "Revenue (SAR)": r.revenue,
    "Costs (SAR)": r.costs,
    "G&A (SAR)": r.ganda,
    "Result (SAR)": r.result,
  };
}

// ---------------------------------------------------------------------------
// Budget export (spec §15) — budget vs actual, one row per budget.
// Format designed in Chunk 8 (no existing format was supplied).
// ---------------------------------------------------------------------------

export const BUDGET_CSV_COLUMNS = [
  "Month",
  "Company",
  "Project",
  "Category",
  "Budget (SAR)",
  "Actual (SAR)",
  "Variance (SAR)",
  "Utilisation %",
  "Over Budget",
] as const;

export function budgetCsvRow(r: BudgetComparisonRow): Record<string, unknown> {
  return {
    Month: monthLabel(r.month),
    Company: r.company_name ?? "",
    Project: r.project_name ?? "Company level",
    Category: r.category_label ?? "",
    "Budget (SAR)": r.amount,
    "Actual (SAR)": r.actual,
    "Variance (SAR)": r.variance,
    "Utilisation %": r.utilisation ?? "",
    "Over Budget": r.overBudget ? "Yes" : "No",
  };
}
