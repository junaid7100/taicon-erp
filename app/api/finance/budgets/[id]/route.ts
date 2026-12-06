import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getBudget, isValidMonth, monthLabel } from "@/lib/ledger";

// Edit a budget's amount (or move it to another month). The comparison
// always re-reads the ledger view, so an edit is reflected immediately.
// There is no delete: a budget set by mistake is corrected to SAR 0 or
// to the right amount, never silently removed.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const budget = await getBudget(id);
  if (!budget) return error("Budget not found", 404);
  const body = await req.json().catch(() => ({}));
  const amount = body.amount !== undefined ? Number(body.amount) : budget.amount;
  if (!Number.isFinite(amount) || amount < 0) return error("amount must be 0 or more", 400);
  const month = body.month ? String(body.month) : budget.month;
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  if (month !== budget.month) {
    const db = getDb();
    const clash = await db
      .prepare("SELECT id FROM budgets WHERE company_id = ? AND (project_id IS ? OR project_id = ?) AND category_id = ? AND month = ? AND id != ?")
      .get(budget.company_id, budget.project_id, budget.project_id, budget.category_id, month, id) as { id: string } | undefined;
    if (clash) return error(`A budget already exists for ${budget.category_label} in ${monthLabel(month)}`, 409);
  }
  await getDb().prepare("UPDATE budgets SET amount = ?, month = ?, updated_at = ? WHERE id = ?").run(amount, month, nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Budget", recordId: id,
    summary: `Updated budget: ${budget.category_label}, ${monthLabel(budget.month)}, SAR ${budget.amount} → SAR ${amount}`,
    oldValue: { amount: budget.amount, month: budget.month },
    newValue: { amount, month },
  });
  return json({ budget: await getBudget(id) });
}
