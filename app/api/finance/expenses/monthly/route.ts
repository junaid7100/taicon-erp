import { requireRoles, json, error } from "@/lib/api";
import { isValidMonth } from "@/lib/payroll";
import { monthlyExpenseTotals } from "@/lib/finance";

// Monthly expenses — live §10.4 pattern: expenses, net of VAT, VAT,
// total, categories, average per expense, daily spend.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const now = new Date();
  const month = q.get("month") || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const filters: { companyId?: string; projectId?: string; categoryId?: string; taxType?: "VAT" | "NON_VAT"; kind?: "project" | "ganda" } = {};
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  if (q.get("categoryId")) filters.categoryId = q.get("categoryId")!;
  if (q.get("taxType") === "VAT" || q.get("taxType") === "NON_VAT") filters.taxType = q.get("taxType") as "VAT" | "NON_VAT";
  // Default: project expenses (live §10.4). ?kind=ganda shows the
  // Company G&A month instead — G&A is reported separately in the
  // Company P&L (spec §14), not mixed into project expenses.
  filters.kind = q.get("kind") === "ganda" ? "ganda" : "project";
  const summary = await monthlyExpenseTotals(month, filters);
  return json({ summary });
}
