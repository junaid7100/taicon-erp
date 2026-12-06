import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listExpenses, getExpense, insertExpense, validateExpenseInput, checkPettyCashRoom,
  expenseInputFromBody, masterValueLabel, vatAmounts, type TaxType,
} from "@/lib/finance";

// Expenses — spec §7.2–§7.3. ONE expense model for project expenses and
// direct payments; Payment Method is what distinguishes them. Filter tabs
// follow the live page: All / VAT / Non-VAT / Petty cash / Direct payments.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const tab = q.get("tab") || "all";
  const filters: Parameters<typeof listExpenses>[0] = { kind: "project" };
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  if (q.get("categoryId")) filters.categoryId = q.get("categoryId")!;
  if (q.get("month")) filters.month = q.get("month")!;
  if (q.get("from")) filters.from = q.get("from")!;
  if (q.get("to")) filters.to = q.get("to")!;
  if (q.get("search")) filters.search = q.get("search")!;
  if (tab === "vat") filters.taxType = "VAT";
  if (tab === "non-vat") filters.taxType = "NON_VAT";
  if (tab === "petty-cash") {
    const pm = await getDb().prepare("SELECT id FROM master_list_values WHERE type = 'PAYMENT_METHOD' AND label = 'Petty Cash'").get() as { id: string } | undefined;
    if (pm) filters.paymentMethodId = pm.id;
  }
  if (tab === "direct") {
    // Direct payments = every payment method except Petty Cash.
    const methods = await getDb().prepare("SELECT id FROM master_list_values WHERE type = 'PAYMENT_METHOD' AND is_active = 1 AND label != 'Petty Cash'").all() as { id: string }[];
    const rows = (await listExpenses(filters)).filter((e) => methods.some((m) => m.id === e.payment_method_id));
    const totals = expenseTotals(rows);
    return json({ expenses: rows, totals, lists: await lists() });
  }
  const expenses = await listExpenses(filters);
  const totals = expenseTotals(expenses);
  return json({ expenses, totals, lists: await lists() });
}

function expenseTotals(rows: Awaited<ReturnType<typeof listExpenses>>) {
  return {
    count: rows.length,
    base: rows.reduce((s, r) => s + r.base_amount, 0),
    vat: rows.reduce((s, r) => s + r.vat_amount, 0),
    total: rows.reduce((s, r) => s + r.total_amount, 0),
  };
}

async function lists() {
  const db = getDb();
  const active = async (type: string) =>
    await db.prepare("SELECT id, label FROM master_list_values WHERE type = ? AND is_active = 1 ORDER BY sort_order, label").all(type) as { id: string; label: string }[];
  return {
    categories: await active("EXPENSE_CATEGORY"),
    paymentMethods: await active("PAYMENT_METHOD"),
    gaCategories: await active("GA_CATEGORY"),
  };
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = expenseInputFromBody(body, false);
  const invalid = await validateExpenseInput(input);
  if (invalid) return error(invalid, 400);
  const total = vatAmounts(input.taxType, input.baseAmount, input.vatRate ?? null).totalAmount;
  if (input.pettyCashAllocationId) {
    const room = await checkPettyCashRoom(input.pettyCashAllocationId, total);
    if (room) return error(room, 400);
  }
  const expense = await insertExpense(input, auth.user.id);
  const methodLabel = await masterValueLabel(input.paymentMethodId);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Expense", recordId: expense.id,
    summary: `Recorded expense of SAR ${expense.total_amount} (${expense.category_label}, ${methodLabel}${expense.petty_cash_allocation_id ? ", petty cash" : ""})`,
    newValue: { total: expense.total_amount, base: expense.base_amount, vat: expense.vat_amount, taxType: expense.tax_type, date: expense.expense_date },
  });
  return json({ expense }, 201);
}
