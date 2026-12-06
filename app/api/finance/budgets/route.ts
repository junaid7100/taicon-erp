import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listBudgets, budgetVsActual, getBudget, isValidMonth, monthLabel } from "@/lib/ledger";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// Budgets (spec §14): Finance sets a budget amount per category per
// month, company level or for one project. The comparison against
// actuals comes from the ledger view (lib/ledger.ts budgetVsActual) —
// a company-level budget covers the whole company, a project budget
// covers only that project. One budget per company/project/category/
// month (a duplicate returns 409).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const companyId = q.get("companyId") || undefined;
  const projectId = q.get("projectId") || undefined;
  const comparison = await budgetVsActual(month, { companyId, projectId });
  const db = getDb();
  const companies = ((await db.prepare("SELECT id, name FROM companies ORDER BY name").all()) as { id: string; name: string }[]).map((c) => ({ id: c.id, name: c.name }));
  const projects = ((await db.prepare("SELECT id, name FROM projects ORDER BY name").all()) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }));
  const categories = (await db.prepare("SELECT id, label, type FROM master_list_values WHERE type IN ('EXPENSE_CATEGORY', 'GA_CATEGORY') AND is_active = 1 ORDER BY type, label").all() as { id: string; label: string; type: string }[]);
  return json({
    month: comparison.month,
    label: comparison.label,
    rows: comparison.rows,
    totals: comparison.totals,
    companies,
    projects,
    categories,
    allBudgets: await listBudgets({ companyId, projectId }),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const db = getDb();
  const companyId = String(body.companyId || "");
  const company = await db.prepare("SELECT id, name FROM companies WHERE id = ?").get(companyId) as { id: string; name: string } | undefined;
  if (!company) return error("Company not found", 400);
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const project = await db.prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!project) return error("Project not found in this company", 400);
  }
  const categoryId = String(body.categoryId || "");
  const category = await db.prepare("SELECT id, label, type FROM master_list_values WHERE id = ? AND is_active = 1").get(categoryId) as { id: string; label: string; type: string } | undefined;
  if (!category || (category.type !== "EXPENSE_CATEGORY" && category.type !== "GA_CATEGORY")) {
    return error("Category must be an active expense category or G&A category", 400);
  }
  const month = String(body.month || "");
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount < 0) return error("amount must be 0 or more", 400);
  const existing = await db
    .prepare("SELECT id FROM budgets WHERE company_id = ? AND (project_id IS ? OR project_id = ?) AND category_id = ? AND month = ?")
    .get(companyId, projectId, projectId, categoryId, month) as { id: string } | undefined;
  if (existing) return error(`A budget already exists for ${category.label} in ${monthLabel(month)} — edit it instead`, 409);
  const id = cuid();
  const now = nowIso();
  await db.prepare(
    `INSERT INTO budgets (id, company_id, project_id, category_id, month, amount, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, companyId, projectId, categoryId, month, amount, auth.user.id, now, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Budget", recordId: id,
    summary: `Set budget for ${company.name}${projectId ? " (project)" : ""}: ${category.label}, ${monthLabel(month)}, SAR ${amount}`,
    newValue: { categoryId, month, amount },
  });
  return json({ budget: await getBudget(id) }, 201);
}
