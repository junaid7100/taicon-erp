import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { computeRun, getPayrollLines, monthLabel } from "@/lib/payroll";

// Payroll runs — spec §6. "Start a run" (Company, Month, Year). Existing
// runs for the same period are reopened, not duplicated (live Payroll page
// note). Finance + Chief Admin only — Admin has no payroll access (spec §3).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

const RUN_SELECT = `
  r.*, c.name AS company_name,
  (SELECT COUNT(*) FROM payroll_lines l WHERE l.run_id = r.id) AS line_count,
  (SELECT COALESCE(SUM(l.net_salary), 0) FROM payroll_lines l WHERE l.run_id = r.id) AS total_net,
  (SELECT COALESCE(SUM(l.base_salary), 0) FROM payroll_lines l WHERE l.run_id = r.id) AS total_base
  FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id
`;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const companyId = q.get("companyId") || "";
  let sql = `SELECT ${RUN_SELECT}`;
  const params: string[] = [];
  if (companyId) { sql += " WHERE r.company_id = ?"; params.push(companyId); }
  sql += " ORDER BY r.year DESC, r.month DESC";
  const runs = await getDb().prepare(sql).all(...params) as unknown as Record<string, unknown>[];
  const withLabels = runs.map((r) => ({
    ...r,
    monthLabel: monthLabel(`${r.year}-${String(r.month).padStart(2, "0")}`),
  }));
  return json({ runs: withLabels });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const company = body.companyId
    ? (await getDb().prepare("SELECT id, name FROM companies WHERE id = ?").get(body.companyId) as { id: string; name: string } | undefined)
    : undefined;
  if (!company) return error("Company is required", 400);
  const month = Number(body.month);
  const year = Number(body.year);
  if (!Number.isInteger(month) || month < 1 || month > 12) return error("month must be 1–12", 400);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return error("year must be a four-digit year", 400);
  const existing = await getDb()
    .prepare("SELECT * FROM payroll_runs WHERE company_id = ? AND month = ? AND year = ?")
    .get(company.id, month, year) as { id: string } | undefined;
  if (existing) {
    // Reopen, not duplicate: recompute the existing run's lines from
    // current attendance / salaries / advances / deductions.
    const lines = await computeRun(existing.id);
    await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "PayrollRun", recordId: existing.id, summary: `Reopened payroll run for ${company.name}, ${monthLabel(`${year}-${String(month).padStart(2, "0")}`)} (${lines.length} employees)`, newValue: { month, year } });
    const run = await getDb().prepare(`SELECT ${RUN_SELECT} WHERE r.id = ?`).get(existing.id);
    return json({ run, lines, reopened: true });
  }
  const id = cuid();
  const now = nowIso();
  await getDb()
    .prepare("INSERT INTO payroll_runs (id, company_id, month, year, status, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?)")
    .run(id, company.id, month, year, auth.user.id, now, now);
  const lines = await computeRun(id);
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "PayrollRun", recordId: id, summary: `Started payroll run for ${company.name}, ${monthLabel(`${year}-${String(month).padStart(2, "0")}`)} (${lines.length} employees)`, newValue: { month, year } });
  const run = await getDb().prepare(`SELECT ${RUN_SELECT} WHERE r.id = ?`).get(id);
  return json({ run, lines, reopened: false }, 201);
}
