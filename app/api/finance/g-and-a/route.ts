import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listExpenses, insertExpense, validateExpenseInput, checkPettyCashRoom,
  expenseInputFromBody, masterValueLabel, vatAmounts,
} from "@/lib/finance";

// Company G&A — spec §7.5. Expenses at company level (no project), with
// G&A categories from Master Data. Stored in the SAME expense model as
// project expenses (is_g_and_a = 1, ga_category_id set, category_id NULL,
// project_id NULL) — see the Chunk 7 consumption contract in
// chunks/03-finance-spending.md. G&A reduces the company result after
// project totals (spec §14).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const expenses = await listExpenses({
    kind: "ganda",
    companyId: q.get("companyId") || undefined,
    gaCategoryId: q.get("gaCategoryId") || undefined,
    month: q.get("month") || undefined,
    from: q.get("from") || undefined,
    to: q.get("to") || undefined,
    search: q.get("search") || undefined,
  });
  const totals = {
    count: expenses.length,
    base: expenses.reduce((s, r) => s + r.base_amount, 0),
    vat: expenses.reduce((s, r) => s + r.vat_amount, 0),
    total: expenses.reduce((s, r) => s + r.total_amount, 0),
  };
  const gaCategories = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'GA_CATEGORY' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  const paymentMethods = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'PAYMENT_METHOD' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  return json({ expenses, totals, gaCategories, paymentMethods });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = expenseInputFromBody(body, true);
  const invalid = await validateExpenseInput(input);
  if (invalid) return error(invalid, 400);
  const total = vatAmounts(input.taxType, input.baseAmount, input.vatRate ?? null).totalAmount;
  if (input.pettyCashAllocationId) {
    const room = await checkPettyCashRoom(input.pettyCashAllocationId, total);
    if (room) return error(room, 400);
  }
  const expense = await insertExpense(input, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Expense", recordId: expense.id,
    summary: `Recorded Company G&A expense of SAR ${expense.total_amount} (${expense.ga_category_label}, ${await masterValueLabel(input.paymentMethodId) ?? ""})`,
    newValue: { total: expense.total_amount, base: expense.base_amount, vat: expense.vat_amount, taxType: expense.tax_type, date: expense.expense_date, isGAndA: true },
  });
  return json({ expense }, 201);
}
