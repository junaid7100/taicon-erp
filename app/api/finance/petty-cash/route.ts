import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listAllocations, allocationWithBalance, isValidDate } from "@/lib/finance";

// Petty cash allocations — spec §7.1. Finance allocates cash to a foreman
// (who has NO login — the recipient is a free-text name) for a project, or
// at company level. Site expenses and worker advances reduce the balance;
// the balance is always computed from the transactions (lib/finance.ts).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const allocations = await listAllocations(q.get("companyId") || undefined);
  const totals = {
    allocations: allocations.length,
    allocated: allocations.reduce((s, a) => s + a.balance.allocated, 0),
    spent: allocations.reduce((s, a) => s + a.balance.spent, 0),
    remaining: allocations.reduce((s, a) => s + a.balance.remaining, 0),
  };
  return json({ allocations, totals });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId || "");
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  const foremanName = String(body.foremanName || "").trim();
  if (!foremanName) return error("Recipient (foreman name) is required — foremen have no login", 400);
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!proj) return error("Project not found in this company", 400);
  }
  const reference = String(body.reference || "").trim() || null;
  const notes = String(body.notes || "").trim() || null;
  const id = cuid();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO petty_cash_allocations (id, company_id, project_id, foreman_name, allocation_date, amount, reference, notes, attachment_file_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .run(id, companyId, projectId, foremanName, date, amount, reference, notes, auth.user.id, now, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "PettyCashAllocation", recordId: id,
    summary: `Allocated petty cash of SAR ${amount} to ${foremanName}${reference ? ` (${reference})` : ""}`,
    newValue: { amount, date, foremanName, reference },
  });
  return json({ allocation: await allocationWithBalance(id) }, 201);
}
