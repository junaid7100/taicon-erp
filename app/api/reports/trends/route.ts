import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";
import { monthlyLedger } from "@/lib/ledger";
import { monthlyExpenseTotals } from "@/lib/finance";
import { getSalaryProfile, monthlyAttendanceTotals, MONTH_SHORT } from "@/lib/payroll";
import { listEquipment, computeTimesheet } from "@/lib/equipment";

// GET /api/reports/trends?months=6&companyId=…
// Read-only multi-month series for the charts (Chunk 14). Every figure comes
// from the same lib functions the monthly pages already use — no new data,
// no new formulas, no writes. Sections are role-scoped exactly like the
// dashboard: a role only ever receives the series its own pages may show.
//   money, expenses, payroll → FINANCE, CHIEF_ADMIN
//   equipment               → ADMIN, FINANCE, CHIEF_ADMIN
//   attendance              → HR, CHIEF_ADMIN
// Months with no data return zeros — the charts show a flat line, never a
// made-up number.

function lastMonths(n: number): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

function shortLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return `${MONTH_SHORT[(m ?? 1) - 1]} ${String(y).slice(2)}`;
}

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const role = auth.user.role;
  const q = new URL(req.url).searchParams;
  const months = Math.min(12, Math.max(2, Number(q.get("months") || 6) || 6));
  const companyId = q.get("companyId") || undefined;
  const list = lastMonths(months);

  const out: Record<string, unknown> = { months: list };

  // The three blocks are independent — run them concurrently (Chunk 14
  // fix: they ran one after another, and the equipment/attendance loops
  // re-fetched the same equipment/employee lists for every month).
  const jobs: Promise<void>[] = [];

  if (role === "FINANCE" || role === "CHIEF_ADMIN") {
    jobs.push((async () => {
    // Money in / out / net per month (ledger lib, same as the monthly page).
    out.money = await Promise.all(
      list.map(async (m) => {
        const s = (await monthlyLedger(m, companyId ? { companyId } : {})).summary;
        return { month: m, label: shortLabel(m), in: s.moneyIn, out: s.moneyOut, net: s.net };
      })
    );
    // Total expenses per month (finance lib, same as the monthly page).
    out.expenses = await Promise.all(
      list.map(async (m) => {
        const t = await monthlyExpenseTotals(m, companyId ? { companyId } : {});
        return { month: m, label: shortLabel(m), total: t.total, count: t.count };
      })
    );
    // Payroll totals per month, summed over runs (same totals as the runs list).
    const runRows = (await getDb()
      .prepare(
        `SELECT r.year AS year, r.month AS month,
                COUNT(DISTINCT r.id) AS runs,
                COALESCE(SUM((SELECT COALESCE(SUM(l.net_salary), 0) FROM payroll_lines l WHERE l.run_id = r.id)), 0) AS total_net,
                COALESCE(SUM((SELECT COUNT(*) FROM payroll_lines l WHERE l.run_id = r.id)), 0) AS employees
           FROM payroll_runs r
          ${companyId ? "WHERE r.company_id = ?" : ""}
          GROUP BY r.year, r.month`
      )
      .all(...(companyId ? [companyId] : [])) as { year: number; month: number; runs: number; total_net: number; employees: number }[]);
    const byMonth = new Map(runRows.map((r) => [`${r.year}-${String(r.month).padStart(2, "0")}`, r]));
    out.payroll = list.map((m) => {
      const r = byMonth.get(m);
      return { month: m, label: shortLabel(m), totalNet: r ? r.total_net : 0, runs: r ? r.runs : 0, employees: r ? r.employees : 0 };
    });
    })());
  }

  if (role === "ADMIN" || role === "FINANCE" || role === "CHIEF_ADMIN") {
    jobs.push((async () => {
    // Equipment used / idle / down days per month (same timesheet math as
    // the monthly timesheets page, summed over the fleet). The fleet list
    // is fetched once, not once per month.
    const equipment = await listEquipment(companyId ? { companyId } : {});
    out.equipment = await Promise.all(
      list.map(async (m) => {
        const rows = await Promise.all(equipment.map((e) => computeTimesheet(e.id, m)));
        const used = rows.reduce((s, r) => s + r.usedDays, 0);
        const idle = rows.reduce((s, r) => s + r.idleDays, 0);
        const down = rows.reduce((s, r) => s + r.downDays, 0);
        const counted = used + idle + down;
        return {
          month: m,
          label: shortLabel(m),
          used,
          idle,
          down,
          utilisation: counted === 0 ? null : Math.round((used / counted) * 100),
        };
      })
    );
    })());
  }

  if (role === "HR" || role === "CHIEF_ADMIN") {
    jobs.push((async () => {
    // Attendance present / absent days per month (same per-employee totals
    // as the monthly attendance page, summed over the company). The
    // company and its employee list are fetched once, not once per month.
    const company = companyId
      ? ((await getDb().prepare("SELECT id, name FROM companies WHERE id = ?").get(companyId)) as { id: string } | undefined)
      : ((await getDb().prepare("SELECT id, name FROM companies ORDER BY name LIMIT 1").get()) as { id: string } | undefined);
    const employees = company
      ? ((await getDb()
          .prepare("SELECT id FROM employees WHERE company_id = ? ORDER BY employee_code")
          .all(company.id)) as { id: string }[])
      : [];
    out.attendance = await Promise.all(
      list.map(async (m) => {
        if (!company) return { month: m, label: shortLabel(m), present: 0, absent: 0, rate: null };
        const totals = await Promise.all(
          employees.map(async (e) => {
            const base = (await getSalaryProfile(e.id))?.base_salary ?? 0;
            return monthlyAttendanceTotals(e.id, m, base);
          })
        );
        const present = totals.reduce((s, t) => s + t.presentDays, 0);
        const absent = totals.reduce((s, t) => s + t.absentDays, 0);
        const counted = present + absent;
        return { month: m, label: shortLabel(m), present, absent, rate: counted === 0 ? null : Math.round((present / counted) * 100) };
      })
    );
    })());
  }

  await Promise.all(jobs);

  return json(out);
}
