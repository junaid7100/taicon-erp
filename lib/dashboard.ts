// Role dashboards (Chunk 8, spec §15).
// One shared module used by GET /api/dashboard — the dashboard API is
// the single source of truth for every role's dashboard, and the page
// renders whatever sections the API returns for the signed-in role.
// Server-side role filtering lives here (dashboardForRole): a role's
// response contains ONLY its own sections, so HR can never see Finance
// payroll figures through the API, and Finance can never see HR
// workforce detail — the UI hiding is not the enforcement point.
// Every figure is computed live from the owning chunk's shared module
// (lib/hr.ts, lib/payroll.ts, lib/finance.ts, lib/equipment.ts,
// lib/inventory.ts, lib/structures.ts, lib/ledger.ts) — no dashboard
// number is re-implemented here and none is hardcoded.
//
// ATTENDANCE-GAP RULE (spec §15 says "today's attendance gaps" without
// defining the window — defined here and recorded in
// chunks/08-reports-dashboards.md): the window is the 7 calendar days
// ending yesterday, Fridays excluded (Saudi weekend). A WORKING
// employee has a gap for each working day in that window with no
// attendance record at all (PRESENT or ABSENT both count as recorded).
// Today itself is excluded — attendance is entered from foreman
// information during/after the working day, so today's row is not
// expected to exist yet. Only WORKING employees are checked (Vacation /
// Exit staff do not raise gaps), matching the missing-documents rule in
// lib/hr.ts.
//
// "Current month" is the server month (YYYY-MM) — the same convention
// every monthly page uses.
import { getDb } from "./db";
import type { Role } from "./db";
import { round2, monthLabel } from "./payroll";
import { formatDateShort } from "./dates";
import { missingRequiredDocuments, withExpiry, type EmployeeRow } from "./hr";
import { listAllocations, listExpenses, monthlyExpenseTotals } from "./finance";
import { getPayrollLines } from "./payroll";
import {
  listEquipment, monthlyEquipmentTotals, equipmentCompliance,
  listVendors, vendorAccount, getTimesheetSnapshotFor,
} from "./equipment";
import { stockRegister, listIssues, employeeHoldings } from "./inventory";
import { listStructures, structureWithProgress, claimTotalFor } from "./structures";
import {
  monthlyLedger,
  companyPnl, consolidatedPnl, UNSEEDED_COMPANIES,
} from "./ledger";
import { listCompanyDocuments } from "./company-documents";
import { expiryState } from "./expiry";

export type DashboardRole = Role;

export interface DashboardKpi {
  label: string;
  value: string;
  sub?: string;
  href?: string;
}

export interface DashboardItem {
  label: string;
  detail?: string;
  href?: string;
  /** ok = fine, warn = needs attention soon, bad = overdue / over budget. */
  tone?: "ok" | "warn" | "bad";
}

export interface DashboardSection {
  id: string;
  title: string;
  subtitle: string;
  href?: string;
  kpis: DashboardKpi[];
  items?: DashboardItem[];
}

export interface DashboardData {
  role: Role;
  user: { name: string; username: string };
  month: string;
  monthLabel: string;
  sections: DashboardSection[];
  counts: { companies: number; projects: number; users: number; pendingApprovals: number; auditEvents: number };
  recentActivity: Record<string, unknown>[];
}

const sar = (n: number) => `SAR ${round2(n).toLocaleString("en-US")}`;
const num = (n: number) => round2(n).toLocaleString("en-US");

function currentMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Working days (Sat–Thu, Fridays excluded) in [from, to], oldest first. */
function workingDays(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 5) days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

function addDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

async function workingEmployees(): Promise<EmployeeRow[]> {
  return await getDb()
    .prepare("SELECT e.*, c.name AS company_name, p.name AS project_name, o.label AS occupation_label FROM employees e LEFT JOIN companies c ON c.id = e.company_id LEFT JOIN projects p ON p.id = e.project_id LEFT JOIN master_list_values o ON o.id = e.occupation_id WHERE e.status = 'WORKING' ORDER BY e.employee_code")
    .all() as unknown as EmployeeRow[];
}

// ---------------------------------------------------------------------------
// HR sections (spec §15: workforce; attendance gaps; Working/Vacation/
// Exit; missing documents; expiry alerts)
// ---------------------------------------------------------------------------

async function hrSections(month: string): Promise<DashboardSection[]> {
  const db = getDb();
  // Independent reads run concurrently: on a remote database each
  // sequential round-trip costs hundreds of ms (Chunk 14 fix — the
  // dashboard issued 132 sequential queries and took 75s live).
  const [countRows, workingEmps, docsRows] = await Promise.all([
    db.prepare(
      "SELECT status, COUNT(*) AS n FROM employees GROUP BY status"
    ).all() as Promise<{ status: string; n: number }[]>,
    workingEmployees(),
    db.prepare("SELECT d.*, e.full_name AS employee_name, e.employee_code AS employee_code, t.label AS document_type_label FROM employee_documents d LEFT JOIN employees e ON e.id = d.employee_id LEFT JOIN master_list_values t ON t.id = d.document_type_id WHERE d.is_active = 1").all() as Promise<Parameters<typeof withExpiry>[0][]>,
  ]);
  const counts = (countRows as { status: string; n: number }[]).reduce<Record<string, number>>((m, r) => {
    m[r.status] = r.n;
    return m;
  }, {});
  const working = counts.WORKING ?? 0;
  const docs = (docsRows as Parameters<typeof withExpiry>[0][]).map(withExpiry);
  const vacation = counts.VACATION ?? 0;
  const rejoining = counts.REJOINING ?? 0;
  const exit = counts.EXIT ?? 0;
  const total = working + vacation + rejoining + exit;

  // --- Attendance gaps (rule defined in the header comment). ---
  const today = todayIso();
  const windowTo = addDays(today, -1);
  const windowFrom = addDays(today, -7);
  const windowDays = workingDays(windowFrom, windowTo);
  const gapEmployees = (
    await Promise.all(
      workingEmps.map(async (emp) => {
        const recorded = new Set(
          ((await db.prepare("SELECT work_date FROM employee_attendance WHERE employee_id = ? AND work_date >= ? AND work_date <= ?").all(emp.id, windowFrom, windowTo)) as { work_date: string }[]).map((r) => r.work_date)
        );
        const missing = windowDays.filter((d) => !recorded.has(d));
        return missing.length > 0 ? { employee: emp, missing } : null;
      })
    )
  ).filter((g): g is { employee: EmployeeRow; missing: string[] } => g !== null);
  const gapDaysTotal = gapEmployees.reduce((s, g) => s + g.missing.length, 0);

  // --- Missing required documents (lib/hr.ts — same rule as the
  // Documents page: WORKING employees only). ---
  const missing = (
    await Promise.all(
      workingEmps.map(async (emp) => {
        const labels = (await missingRequiredDocuments(emp)).map((m) => m.label);
        return labels.length > 0 ? { employee: emp, labels } : null;
      })
    )
  ).filter((m): m is { employee: EmployeeRow; labels: string[] } => m !== null);
  const missingItems = missing.reduce((s, m) => s + m.labels.length, 0);

  // --- Expiry alerts (30-day engine, lib/hr.ts + lib/expiry.ts). ---
  const byState = { expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 };
  for (const d of docs) {
    if (d.state === "Expired") byState.expired += 1;
    else if (d.state === "Urgent") byState.urgent += 1;
    else if (d.state === "Expiring Soon") byState.expiringSoon += 1;
    else if (d.state === "Expires Today") byState.expiresToday += 1;
    else byState.normal += 1;
  }
  const attentionDocs = docs
    .filter((d) => d.state !== "Normal")
    .sort((a, b) => (a.expiry_date ?? "").localeCompare(b.expiry_date ?? ""));

  return [
    {
      id: "hr-workforce",
      title: "Workforce",
      subtitle: "Employees by status — the employee register is the source.",
      href: "/hr/employees",
      kpis: [
        { label: "Working", value: `${working}`, sub: "active employees", href: "/hr/employees" },
        { label: "On vacation", value: `${vacation}`, sub: "VACATION status", href: "/hr/employees" },
        { label: "Rejoining", value: `${rejoining}`, sub: "REJOINING status", href: "/hr/employees" },
        { label: "Exit", value: `${exit}`, sub: "EXIT status", href: "/hr/employees" },
        { label: "Total", value: `${total}`, sub: "all employees", href: "/hr/employees" },
      ],
    },
    {
      id: "hr-attendance-gaps",
      title: "Attendance gaps",
      subtitle: `WORKING employees with no attendance record on a working day in ${formatDateShort(windowFrom)} – ${formatDateShort(windowTo)} (last 7 days, Fridays excluded).`,
      href: "/hr/attendance",
      kpis: [
        { label: "Employees with gaps", value: `${gapEmployees.length}`, sub: `of ${working} working`, href: "/hr/attendance" },
        { label: "Missing days", value: `${gapDaysTotal}`, sub: `${windowDays.length} working days in the window`, href: "/hr/attendance" },
        { label: "Working days checked", value: `${windowDays.length}`, sub: `${formatDateShort(windowFrom)} – ${formatDateShort(windowTo)}` },
      ],
      items: gapEmployees.map((g) => ({
        label: `${g.employee.full_name} (${g.employee.employee_code})`,
        detail: `${g.missing.length} missing day${g.missing.length === 1 ? "" : "s"}: ${g.missing.map(formatDateShort).join(", ")}`,
        href: `/hr/employees/${g.employee.id}`,
        tone: "warn" as const,
      })),
    },
    {
      id: "hr-missing-documents",
      title: "Missing required documents",
      subtitle: "Required documents (by occupation) that WORKING employees do not hold — same rule as the Documents page.",
      href: "/hr/documents",
      kpis: [
        { label: "Employees missing", value: `${missing.length}`, sub: `of ${working} working`, href: "/hr/documents" },
        { label: "Missing documents", value: `${missingItems}`, sub: "required types not held", href: "/hr/documents" },
      ],
      items: missing.flatMap((m) =>
        m.labels.map((label) => ({
          label: `${m.employee.full_name} (${m.employee.employee_code})`,
          detail: `Missing: ${label}`,
          href: `/hr/employees/${m.employee.id}`,
          tone: "bad" as const,
        }))
      ),
    },
    {
      id: "hr-expiry-alerts",
      title: "Document expiry alerts",
      subtitle: "Active employee documents by 30-day expiry state.",
      href: "/hr/documents/monthly",
      kpis: [
        { label: "Expired", value: `${byState.expired}`, sub: "past expiry date", href: "/hr/documents" },
        { label: "Urgent", value: `${byState.urgent}`, sub: "1–7 days left", href: "/hr/documents" },
        { label: "Expiring soon", value: `${byState.expiringSoon}`, sub: "8–30 days left", href: "/hr/documents" },
        { label: "Expires today", value: `${byState.expiresToday}`, sub: "0 days left", href: "/hr/documents" },
        { label: "Normal", value: `${byState.normal}`, sub: "31+ days left", href: "/hr/documents" },
      ],
      items: attentionDocs.map((d) => ({
        label: `${d.employee_name ?? "?"} — ${d.document_type_label ?? "Document"}`,
        detail: `${d.state} · expires ${formatDateShort(d.expiry_date)}${d.days_to_expiry !== null ? ` (${d.days_to_expiry} day${Math.abs(d.days_to_expiry) === 1 ? "" : "s"}${d.days_to_expiry < 0 ? " overdue" : " left"})` : ""}`,
        href: d.employee_id ? `/hr/employees/${d.employee_id}` : "/hr/documents",
        tone: d.state === "Expired" ? ("bad" as const) : ("warn" as const),
      })),
    },
  ];
}

// ---------------------------------------------------------------------------
// Finance sections (spec §15: petty-cash balances; daily expenses; worker
// advances; payroll status; vendor balances; equipment deductions;
// project P&L; money-in/out) — all from lib/finance.ts, lib/payroll.ts,
// lib/equipment.ts and lib/ledger.ts, never recomputed here.
// ---------------------------------------------------------------------------

async function financeSections(month: string): Promise<DashboardSection[]> {
  const db = getDb();

  // Independent reads run concurrently (Chunk 14 fix — see hrSections).
  const [allocs, exp, gandaRows, projectRows, advances, deductions, latestRun, vendors, pnl, moneyMonth] = await Promise.all([
    listAllocations(),
    monthlyExpenseTotals(month),
    listExpenses({ month, kind: "ganda" }),
    listExpenses({ month, kind: "project" }),
    db.prepare(
      `SELECT a.*, e.full_name AS employee_name, e.employee_code AS employee_code
       FROM employee_advances a LEFT JOIN employees e ON e.id = a.employee_id
       WHERE a.status != 'RECOVERED' ORDER BY a.advance_date`
    ).all() as Promise<Record<string, unknown>[]>,
    db.prepare(
      `SELECT d.*, e.full_name AS employee_name, e.employee_code AS employee_code, t.label AS deduction_type_label
       FROM employee_deductions d LEFT JOIN employees e ON e.id = d.employee_id
       LEFT JOIN master_list_values t ON t.id = d.deduction_type_id
       WHERE d.applied_in_run_id IS NULL ORDER BY d.deduction_date`
    ).all() as Promise<Record<string, unknown>[]>,
    db.prepare("SELECT r.*, c.name AS company_name FROM payroll_runs r LEFT JOIN companies c ON c.id = r.company_id ORDER BY r.year DESC, r.month DESC LIMIT 1").get() as Promise<Record<string, unknown> | undefined>,
    listVendors(),
    companyPnl({ month }),
    monthlyLedger(month),
  ]);

  // --- Petty cash (lib/finance.ts allocationBalance). ---
  const allocated = round2(allocs.reduce((s, a) => s + a.amount, 0));
  const spent = round2(allocs.reduce((s, a) => s + a.balance.spent, 0));
  const remaining = round2(allocs.reduce((s, a) => s + a.balance.remaining, 0));

  // --- Expenses this month (lib/finance.ts monthlyExpenseTotals). ---
  const gandaTotal = round2(gandaRows.reduce((s, e) => s + e.total_amount, 0));
  const projectTotal = round2(projectRows.reduce((s, e) => s + e.total_amount, 0));

  // --- Worker advances outstanding (amount − recovered). ---
  const advancesOutstanding = round2(advances.reduce((s, a) => s + (Number(a.amount ?? 0) - Number(a.recovered_amount ?? 0)), 0));
  const deductionsOpen = round2(deductions.reduce((s, d) => s + Number(d.amount ?? 0), 0));

  // --- Payroll: latest run (none seeded yet — the section says so). ---
  // latestRun already fetched in the batch above.
  let payrollKpis: DashboardKpi[];
  let payrollItems: DashboardItem[] | undefined;
  if (!latestRun) {
    payrollKpis = [
      { label: "Latest payroll run", value: "No run yet", sub: "no payroll run recorded", href: "/finance/payroll" },
      { label: "Employees on salary", value: `${((await db.prepare("SELECT COUNT(*) AS n FROM salary_profiles").get()) as { n: number }).n}`, sub: "salary profiles set", href: "/finance/payroll" },
    ];
  } else {
    const runMonth = `${latestRun.year}-${String(latestRun.month as number).padStart(2, "0")}`;
    const lines = await getPayrollLines(String(latestRun.id));
    const netTotal = round2(lines.reduce((s, l) => s + l.net_salary, 0));
    payrollKpis = [
      { label: "Latest payroll run", value: monthLabel(runMonth), sub: `${String(latestRun.status)} · ${String(latestRun.company_name ?? "")}`, href: "/finance/payroll" },
      { label: "Employees paid", value: `${lines.length}`, sub: "lines in the run", href: "/finance/payroll" },
      { label: "Total net salary", value: sar(netTotal), sub: monthLabel(runMonth), href: "/finance/payroll" },
    ];
    payrollItems = lines.map((l) => ({
      label: `${l.employee_name ?? "?"} (${l.employee_code ?? ""})`,
      detail: `Net ${sar(l.net_salary)} · base ${sar(l.base_salary)} · present ${l.present_days}d, absent ${l.absent_days}d`,
      href: "/finance/payroll",
    }));
  }

  // --- Vendor balances (lib/equipment.ts vendorAccount, current month). ---
  // vendors already fetched in the batch above.
  const vendorRows = await Promise.all(vendors.map(async (v) => ({ vendor: v, account: await vendorAccount(v.id, month) })));
  const vendorPayable = round2(vendorRows.reduce((s, r) => s + r.account.payable, 0));
  const vendorPaid = round2(vendorRows.reduce((s, r) => s + r.account.paid, 0));
  const vendorBalance = round2(vendorRows.reduce((s, r) => s + r.account.balance, 0));
  const vendorDeductionsPending = round2(vendorRows.reduce((s, r) => s + r.account.deductionsPending, 0));

  // --- P&L summary + money in/out (lib/ledger.ts — single source).
  // Scoped to the current month, like the rest of the dashboard: the
  // Dec 2026 figures are the seed's hand-computed ones (revenue 25,000,
  // costs 20,500, result 4,500, G&A 4,500, company result 0). An
  // unfiltered companyPnl() would also pull in the Jan 2027 advance
  // (SAR 500, dated after the current month) and read −500.
  // pnl and moneyMonth already fetched in the batch above.

  return [
    {
      id: "fin-petty-cash",
      title: "Petty cash",
      subtitle: "Allocations and their live balances (allocated − spent).",
      href: "/finance/petty-cash",
      kpis: [
        { label: "Allocated", value: sar(allocated), sub: `${allocs.length} allocation${allocs.length === 1 ? "" : "s"}`, href: "/finance/petty-cash" },
        { label: "Spent", value: sar(spent), sub: "expenses + advances", href: "/finance/petty-cash" },
        { label: "Remaining", value: sar(remaining), sub: "balance held", href: "/finance/petty-cash" },
      ],
      items: allocs.map((a) => ({
        label: `${a.foreman_name} — ${a.company_name ?? ""}`,
        detail: `${sar(a.amount)} allocated · ${sar(a.balance.spent)} spent (${sar(a.balance.expensesTotal)} expenses, ${sar(a.balance.advancesTotal)} advances) · ${sar(a.balance.remaining)} remaining · ${formatDateShort(a.allocation_date)}`,
        href: "/finance/petty-cash",
        tone: a.balance.remaining <= 0 ? ("bad" as const) : undefined,
      })),
    },
    {
      id: "fin-expenses-month",
      title: `Expenses — ${monthLabel(month)}`,
      subtitle: "Project expenses and Company G&A recorded this month.",
      href: "/finance/expenses/monthly",
      kpis: [
        { label: "Expenses", value: `${exp.count}`, sub: "this month", href: "/finance/expenses/monthly" },
        { label: "Total", value: sar(exp.total), sub: `base ${sar(exp.baseTotal)} + VAT ${sar(exp.vatTotal)}`, href: "/finance/expenses/monthly" },
        { label: "Project expenses", value: sar(projectTotal), sub: "charged to projects", href: "/finance/expenses" },
        { label: "Company G&A", value: sar(gandaTotal), sub: "company level only", href: "/finance/g-and-a" },
      ],
    },
    {
      id: "fin-advances",
      title: "Worker advances & deductions",
      subtitle: "Advances not yet recovered and deductions not yet applied to a payroll run.",
      href: "/finance/advances-deductions",
      kpis: [
        { label: "Advances outstanding", value: sar(advancesOutstanding), sub: `${advances.length} open advance${advances.length === 1 ? "" : "s"}`, href: "/finance/advances-deductions" },
        { label: "Deductions open", value: sar(deductionsOpen), sub: `${deductions.length} not yet applied`, href: "/finance/advances-deductions" },
      ],
      items: [
        ...advances.map((a) => ({
          label: `${String(a.employee_name ?? "?")} (${String(a.employee_code ?? "")})`,
          detail: `Advance ${sar(Number(a.amount ?? 0))} · ${sar(Number(a.recovered_amount ?? 0))} recovered · ${sar(Number(a.amount ?? 0) - Number(a.recovered_amount ?? 0))} outstanding · ${formatDateShort(String(a.advance_date))}${a.reference ? ` · ${String(a.reference)}` : ""}`,
          href: "/finance/advances-deductions",
          tone: "warn" as const,
        })),
        ...deductions.map((d) => ({
          label: `${String(d.employee_name ?? "?")} (${String(d.employee_code ?? "")})`,
          detail: `Deduction ${sar(Number(d.amount ?? 0))} · ${String(d.deduction_type_label ?? "Deduction")} · ${formatDateShort(String(d.deduction_date))}`,
          href: "/finance/advances-deductions",
          tone: "warn" as const,
        })),
      ],
    },
    {
      id: "fin-payroll",
      title: "Payroll status",
      subtitle: "Latest payroll run and its net salaries.",
      href: "/finance/payroll",
      kpis: payrollKpis,
      items: payrollItems,
    },
    {
      id: "fin-vendors",
      title: "Vendor balances",
      subtitle: `Rental vendor accounts for ${monthLabel(month)} — gross rent, deductions, prior advances, payable, paid, balance.`,
      href: "/equipment/vendors",
      kpis: [
        { label: "Vendors", value: `${vendors.length}`, sub: "rental vendors", href: "/equipment/vendors" },
        { label: "Payable", value: sar(vendorPayable), sub: monthLabel(month), href: "/equipment/vendors" },
        { label: "Paid", value: sar(vendorPaid), sub: monthLabel(month), href: "/equipment/vendors" },
        { label: "Balance", value: sar(vendorBalance), sub: "still owed", href: "/equipment/vendors" },
        { label: "Deductions pending", value: sar(vendorDeductionsPending), sub: "recorded, not applied", href: "/equipment/vendors" },
      ],
      items: vendorRows.map((r) => ({
        label: r.vendor.name ?? "?",
        detail: `Gross rent ${sar(r.account.grossRent)} · deductions applied ${sar(r.account.deductionsApplied)} · prior advances ${sar(r.account.priorAdvances)} · payable ${sar(r.account.payable)} · paid ${sar(r.account.paid)} · balance ${sar(r.account.balance)}`,
        href: "/equipment/vendors",
        tone: r.account.balance > 0 ? ("warn" as const) : undefined,
      })),
    },
    {
      id: "fin-pnl",
      title: `P&L summary — ${monthLabel(month)}`,
      subtitle: "Project P&L minus Company G&A for the current month — from the ledger, so it can never disagree with the money-in/out statement.",
      href: "/reports/company-pnl",
      kpis: [
        { label: "Revenue", value: sar(pnl.totals.revenue), sub: monthLabel(month), href: "/reports/project-pnl" },
        { label: "Project costs", value: sar(pnl.totals.costs), sub: monthLabel(month), href: "/reports/project-pnl" },
        { label: "Project result", value: sar(pnl.totals.projectResult), sub: "revenue − costs", href: "/reports/project-pnl" },
        { label: "Company G&A", value: sar(pnl.totals.ganda), sub: "company level only", href: "/reports/company-pnl" },
        { label: "Company result", value: sar(pnl.totals.result), sub: "project result − G&A", href: "/reports/company-pnl" },
      ],
    },
    {
      id: "fin-money",
      title: `Money in / out — ${monthLabel(month)}`,
      subtitle: "The ledger view for the current month (claims in, expenses/payroll/vendor payments/idle cost out).",
      href: "/finance/ledger/monthly",
      kpis: [
        { label: "Money in", value: sar(moneyMonth.summary.moneyIn), sub: `${moneyMonth.summary.moneyInCount} event${moneyMonth.summary.moneyInCount === 1 ? "" : "s"} · ${monthLabel(month)}`, href: "/finance/ledger" },
        { label: "Money out", value: sar(moneyMonth.summary.moneyOut), sub: `${moneyMonth.summary.moneyOutCount} events · ${monthLabel(month)}`, href: "/finance/ledger" },
        { label: "Net", value: sar(moneyMonth.summary.net), sub: monthLabel(month), href: "/finance/ledger" },
        { label: "Cash out", value: sar(moneyMonth.summary.cashOut), sub: "excluding internal cost", href: "/finance/ledger" },
        { label: "Internal (non-cash)", value: sar(moneyMonth.summary.internalOut), sub: "owned idle expense", href: "/finance/ledger" },
        { label: "Events", value: `${moneyMonth.summary.count}`, sub: `in ${monthLabel(month)}`, href: "/finance/ledger" },
      ],
    },
  ];
}

// ---------------------------------------------------------------------------
// Admin sections (spec §15: equipment utilization/absence/breakdown;
// rental timesheets; equipment expiry; stock balance; issued PPE/tools;
// low stock; structure progress)
// ---------------------------------------------------------------------------

async function adminSections(month: string): Promise<DashboardSection[]> {
  const db = getDb();

  // Independent reads run concurrently (Chunk 14 fix — see hrSections).
  // getTimesheetSnapshotFor is called ONCE per equipment here (it was
  // called twice before: once for the idle expense, once for the
  // snapshot flags) — same values, half the queries.
  const [equipment, stock, issues, holdings, structuresRaw, withAttendanceRow] = await Promise.all([
    listEquipment(),
    stockRegister(),
    listIssues({ month }),
    employeeHoldings(),
    listStructures(),
    db.prepare(
      "SELECT COUNT(DISTINCT equipment_id) AS n FROM equipment_attendance WHERE work_date >= ? AND work_date <= ?"
    ).get(`${month}-01`, `${month}-31`) as Promise<{ n: number }>,
  ]);
  const [totals, snapshotFlags, compliance, structures] = await Promise.all([
    Promise.all(equipment.map(async (e) => ({ equipment: e, t: await monthlyEquipmentTotals(e.id, month) }))),
    Promise.all(equipment.map((e) => getTimesheetSnapshotFor(e.id, month))),
    Promise.all(equipment.map(async (e) => ({ equipment: e, c: await equipmentCompliance(e.id) }))),
    Promise.all(structuresRaw.map(structureWithProgress)),
  ]);
  const claimedTotal = round2((await Promise.all(structures.map(async (st) => await claimTotalFor(st.id, null)))).reduce((s, x) => s + x, 0));

  // --- Equipment utilisation (lib/equipment.ts monthlyEquipmentTotals). ---
  const used = totals.reduce((s, r) => s + r.t.usedDays, 0);
  const idle = totals.reduce((s, r) => s + r.t.idleDays, 0);
  const down = totals.reduce((s, r) => s + r.t.downDays, 0);
  const counted = used + idle + down;
  const utilisation = counted === 0 ? null : round2((used / counted) * 100);
  const idleExpense = round2(snapshotFlags.reduce((s, ts) => s + (ts ? ts.idleExpense : 0), 0));

  // --- Timesheets: generated snapshots vs equipment with attendance. ---
  const withAttendance = (withAttendanceRow as { n: number }).n;
  const snapshots = snapshotFlags.filter(Boolean).length;
  const missingTimesheetEquipment = equipment.filter((_, i) => !snapshotFlags[i]);

  // --- Compliance-document expiry (lib/equipment.ts equipmentCompliance). ---
  const compExpired = compliance.reduce((s, r) => s + r.c.expired, 0);
  const compUrgent = compliance.reduce((s, r) => s + r.c.urgent, 0);
  const compSoon = compliance.reduce((s, r) => s + r.c.expiringSoon, 0);
  const compDocs = compliance.reduce((s, r) => s + r.c.documents.length, 0);
  const compAttention = compliance.flatMap((r) =>
    r.c.documents
      .filter((d) => d.expiry_state && d.expiry_state !== "Normal")
      .map((d) => ({ equipment: r.equipment, doc: d }))
  );

  // --- Stock levels + low stock (lib/inventory.ts stockRegister). ---
  // stock already fetched in the batch above.
  const lowStock = stock.filter((r) => r.low_stock);
  const stockBalanceTotal = round2(stock.reduce((s, r) => s + r.balance, 0));

  // --- Issued items this month + employee holdings. ---
  // issues and holdings already fetched in the batch above.
  const issuedQty = round2(issues.reduce((s, i) => s + i.quantity, 0));
  const heldQty = round2(holdings.reduce((s, h) => s + h.held, 0));

  // --- Structure progress (lib/structures.ts). ---
  // structures already fetched in the batch above; claimedTotal too.
  const complete = structures.filter((s) => s.status === "COMPLETE").length;
  const partial = structures.filter((s) => s.status === "PARTIALLY_COMPLETE").length;
  const notStarted = structures.filter((s) => s.status === "NOT_STARTED").length;

  return [
    {
      id: "admin-equipment",
      title: `Equipment utilisation — ${monthLabel(month)}`,
      subtitle: "Used ÷ (used + idle + down) from equipment attendance.",
      href: "/equipment/attendance/monthly",
      kpis: [
        { label: "Equipment", value: `${equipment.length}`, sub: "in the register", href: "/equipment" },
        { label: "Utilisation", value: utilisation === null ? "—" : `${num(utilisation)}%`, sub: `${used} used / ${counted} counted days`, href: "/equipment/attendance/monthly" },
        { label: "Used days", value: `${used}`, sub: monthLabel(month), href: "/equipment/attendance/monthly" },
        { label: "Idle days", value: `${idle}`, sub: monthLabel(month), href: "/equipment/attendance/monthly" },
        { label: "Breakdown days", value: `${down}`, sub: monthLabel(month), href: "/equipment/attendance/monthly" },
      ],
      items: totals.map((r) => ({
        label: `${r.equipment.equipment_code ?? "?"} — ${r.equipment.type_label ?? r.equipment.ownership ?? ""}`,
        detail: `Used ${r.t.usedDays}d · idle ${r.t.idleDays}d · down ${r.t.downDays}d · off-hire ${r.t.offHireDays}d · utilisation ${r.t.utilisation === null ? "—" : `${num(r.t.utilisation)}%`}`,
        href: "/equipment",
        tone: r.t.downDays > 0 ? ("warn" as const) : undefined,
      })),
    },
    {
      id: "admin-timesheets",
      title: `Rental timesheets — ${monthLabel(month)}`,
      subtitle: "Monthly timesheets generated from attendance; a missing snapshot means the month's timesheet has not been generated yet.",
      href: "/equipment/timesheets",
      kpis: [
        { label: "Timesheets generated", value: `${snapshots}`, sub: `of ${equipment.length} equipment`, href: "/equipment/timesheets" },
        { label: "Equipment with attendance", value: `${withAttendance}`, sub: monthLabel(month), href: "/equipment/attendance/monthly" },
        { label: "Idle expense (snapshotted)", value: sar(idleExpense), sub: "owned idle cost in snapshots", href: "/equipment/timesheets" },
      ],
      items: missingTimesheetEquipment
        .map((e) => ({
          label: `${e.equipment_code ?? "?"} — timesheet not generated`,
          detail: `No snapshot for ${monthLabel(month)} yet`,
          href: "/equipment/timesheets",
          tone: "warn" as const,
        })),
    },
    {
      id: "admin-compliance",
      title: "Equipment compliance expiry",
      subtitle: "Equipment documents by 30-day expiry state (same engine as employee documents).",
      href: "/equipment",
      kpis: [
        { label: "Documents", value: `${compDocs}`, sub: "active equipment documents", href: "/equipment" },
        { label: "Expired", value: `${compExpired}`, sub: "past expiry date", href: "/equipment" },
        { label: "Urgent", value: `${compUrgent}`, sub: "1–7 days left", href: "/equipment" },
        { label: "Expiring soon", value: `${compSoon}`, sub: "8–30 days left", href: "/equipment" },
      ],
      items: compAttention.map((r) => ({
        label: `${r.equipment.equipment_code ?? "?"} — ${r.doc.document_type_label ?? "Document"}`,
        detail: `${r.doc.expiry_state} · expires ${formatDateShort(r.doc.expiry_date)}`,
        href: "/equipment",
        tone: r.doc.expiry_state === "Expired" ? ("bad" as const) : ("warn" as const),
      })),
    },
    {
      id: "admin-stock",
      title: "Stock levels",
      subtitle: "Computed balances (received − issued + good returns + adjustments) per store / item / variant.",
      href: "/inventory",
      kpis: [
        { label: "Stock lines", value: `${stock.length}`, sub: "store / item / variant", href: "/inventory" },
        { label: "Low-stock lines", value: `${lowStock.length}`, sub: "balance at or below minimum", href: "/inventory" },
        { label: "Total on hand", value: `${num(stockBalanceTotal)}`, sub: "units across all lines", href: "/inventory" },
      ],
      items: lowStock.map((r) => ({
        label: `${r.item_name}${r.variant_label ? ` (${r.variant_label})` : ""} — ${r.store_name ?? ""}`,
        detail: `Balance ${num(r.balance)} · minimum ${num(r.min_stock)} — low stock`,
        href: "/inventory",
        tone: "bad" as const,
      })),
    },
    {
      id: "admin-issued",
      title: `Issued items — ${monthLabel(month)}`,
      subtitle: "PPE / tools issued to employees this month, and what employees currently hold.",
      href: "/inventory/issues",
      kpis: [
        { label: "Issues", value: `${issues.length}`, sub: monthLabel(month), href: "/inventory/issues" },
        { label: "Quantity issued", value: `${num(issuedQty)}`, sub: monthLabel(month), href: "/inventory/issues" },
        { label: "Currently held", value: `${num(heldQty)}`, sub: `by ${new Set(holdings.map((h) => h.employee_id)).size} employees`, href: "/inventory/employee-holdings" },
      ],
      items: issues.map((i) => ({
        label: `${i.employee_name ?? "?"} (${i.employee_code ?? ""}) — ${i.item_name}${i.variant_label ? ` (${i.variant_label})` : ""}`,
        detail: `${num(i.quantity)} units · ${formatDateShort(i.issue_date)} · ${i.store_name ?? ""}`,
        href: "/inventory/issues",
      })),
    },
    {
      id: "admin-structures",
      title: "Structure progress",
      subtitle: "Physical progress per structure (claims are money, not progress — see Chunk 6).",
      href: "/structures",
      kpis: [
        { label: "Structures", value: `${structures.length}`, sub: "in the register", href: "/structures" },
        { label: "Complete", value: `${complete}`, sub: "fully complete", href: "/structures" },
        { label: "Partially complete", value: `${partial}`, sub: "in progress", href: "/structures" },
        { label: "Not started", value: `${notStarted}`, sub: "no progress yet", href: "/structures" },
        { label: "Claimed", value: sar(claimedTotal), sub: "payments received", href: "/structures/claims" },
      ],
      items: structures.map((s) => ({
        label: `${s.reference} — ${s.status_label ?? s.status ?? ""}`,
        detail: `${s.total_weight}t · claimed ${sar(s.claimed_total ?? 0)} · ${s.components?.map((c) => `${c.component_label ?? "?"}: ${c.planned_weight}t`).join(", ") ?? ""}`,
        href: "/structures",
        tone: s.status === "COMPLETE" ? ("ok" as const) : undefined,
      })),
    },
  ];
}

// ---------------------------------------------------------------------------
// Chief Admin sections (spec §15: cross-company KPIs; financial summary;
// workforce; equipment utilization/loss; approvals; expiry alerts;
// project/company P&L; audit activity). Chief Admin also sees the HR,
// Finance and Admin sections above — the full picture.
// ---------------------------------------------------------------------------

async function chiefSections(month: string): Promise<DashboardSection[]> {
  const db = getDb();
  const [ay, am] = month.split("-").map(Number);
  const nextMonth = am === 12 ? `${ay + 1}-01` : `${ay}-${String(am + 1).padStart(2, "0")}`;
  // Independent reads run concurrently (Chunk 14 fix — see hrSections).
  const [companies, pnl, consolidated, moneyMonth, approvalCountRows, pending, empDocs, compDocs, eqDocs, auditTotalRow, auditMonthRow, actorsRow, projectsRow, activeUsersRow] = await Promise.all([
    db.prepare("SELECT id, name, status FROM companies ORDER BY name").all() as Promise<{ id: string; name: string; status: string }[]>,
    // Month-scoped, like the Finance P&L section: the Dec 2026
    // consolidated result is 0 (see the note in financeSections — an
    // unfiltered roll-up would pull in the Jan 2027 advance and read −500).
    companyPnl({ month }),
    consolidatedPnl({ month }),
    monthlyLedger(month),
    db.prepare("SELECT status, COUNT(*) AS n FROM approval_requests GROUP BY status").all() as Promise<{ status: string; n: number }[]>,
    db.prepare("SELECT * FROM approval_requests WHERE status = 'PENDING' ORDER BY created_at DESC LIMIT 5").all() as Promise<Record<string, unknown>[]>,
    getDb().prepare("SELECT expiry_date FROM employee_documents WHERE is_active = 1 AND expiry_date IS NOT NULL").all() as Promise<{ expiry_date: string }[]>,
    listCompanyDocuments({}),
    db.prepare("SELECT expiry_date FROM equipment_documents WHERE is_active = 1 AND expiry_date IS NOT NULL").all() as Promise<{ expiry_date: string }[]>,
    db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as Promise<{ n: number }>,
    db.prepare("SELECT COUNT(*) AS n FROM audit_events WHERE created_at >= ? AND created_at < ?").get(`${month}-01T00:00:00.000Z`, `${nextMonth}-01T00:00:00.000Z`) as Promise<{ n: number }>,
    db.prepare("SELECT COUNT(DISTINCT actor_id) AS n FROM audit_events").get() as Promise<{ n: number }>,
    db.prepare("SELECT COUNT(*) AS n FROM projects").get() as Promise<{ n: number }>,
    db.prepare("SELECT COUNT(*) AS n FROM users WHERE status = 'ACTIVE'").get() as Promise<{ n: number }>,
  ]);

  // Per-company workforce / equipment / structure counts.
  const companyItems: DashboardItem[] = await Promise.all(companies.map(async (c) => {
    const emps = ((await db.prepare("SELECT COUNT(*) AS n FROM employees WHERE company_id = ?").get(c.id)) as { n: number }).n;
    const eq = ((await db.prepare("SELECT COUNT(*) AS n FROM equipment WHERE company_id = ?").get(c.id)) as { n: number }).n;
    const st = ((await db.prepare("SELECT COUNT(*) AS n FROM structures WHERE company_id = ?").get(c.id)) as { n: number }).n;
    const row = pnl.companies.find((p) => p.companyId === c.id);
    return {
      label: `${c.name} (${c.status})`,
      detail: `${emps} employees · ${eq} equipment · ${st} structures · result ${sar(row?.result ?? 0)}`,
      href: "/company",
    };
  }));
  for (const name of UNSEEDED_COMPANIES) {
    if (!companies.some((c) => c.name === name)) {
      companyItems.push({ label: `${name} — not set up yet`, detail: "No company record, no transactions", href: "/company" });
    }
  }

  // Approvals by status + pending list.
  const approvalCounts = (approvalCountRows as { status: string; n: number }[]).reduce<Record<string, number>>((m, r) => {
    m[r.status] = r.n;
    return m;
  }, {});

  // Expiry alerts across all three document registers.
  const allExpiry = [
    ...empDocs.map((d) => ({ kind: "Employee", expiry: d.expiry_date })),
    ...compDocs.documents.filter((d) => d.expiry_date).map((d) => ({ kind: "Company", expiry: d.expiry_date as string })),
    ...eqDocs.map((d) => ({ kind: "Equipment", expiry: d.expiry_date })),
  ];
  let expiredAll = 0, urgentAll = 0, soonAll = 0;
  for (const d of allExpiry) {
    const st = expiryState(d.expiry);
    if (st === "Expired") expiredAll += 1;
    else if (st === "Urgent" || st === "Expires Today") urgentAll += 1;
    else if (st === "Expiring Soon") soonAll += 1;
  }

  // Audit activity.
  const auditTotal = (auditTotalRow as { n: number }).n;
  const auditMonth = (auditMonthRow as { n: number }).n;
  const actors = (actorsRow as { n: number }).n;

  return [
    {
      id: "chief-companies",
      title: "Cross-company KPIs",
      subtitle: "One row per legal company — the roll-up never merges them (spec §14.3).",
      href: "/company",
      kpis: [
        { label: "Companies", value: `${companies.length}`, sub: "seeded companies", href: "/company" },
        { label: "Projects", value: `${(projectsRow as { n: number }).n}`, sub: "all companies", href: "/company/projects" },
        { label: "Active users", value: `${(activeUsersRow as { n: number }).n}`, sub: "of 4 seeded users", href: "/administration/users" },
      ],
      items: companyItems,
    },
    {
      id: "chief-financial",
      title: `Financial summary — ${monthLabel(month)}`,
      subtitle: "Consolidated P&L (TAICON + BTIC + Island) and money in/out for the current month.",
      href: "/reports/consolidated",
      kpis: [
        { label: "Consolidated revenue", value: sar(consolidated.totals.revenue), sub: monthLabel(month), href: "/reports/consolidated" },
        { label: "Consolidated costs", value: sar(consolidated.totals.costs), sub: monthLabel(month), href: "/reports/consolidated" },
        { label: "Consolidated G&A", value: sar(consolidated.totals.ganda), sub: monthLabel(month), href: "/reports/consolidated" },
        { label: "Consolidated result", value: sar(consolidated.totals.result), sub: "revenue − costs − G&A", href: "/reports/consolidated" },
        { label: "Money in", value: sar(moneyMonth.summary.moneyIn), sub: `${moneyMonth.summary.moneyInCount} event${moneyMonth.summary.moneyInCount === 1 ? "" : "s"} · ${monthLabel(month)}`, href: "/finance/ledger" },
        { label: "Money out", value: sar(moneyMonth.summary.moneyOut), sub: `${moneyMonth.summary.moneyOutCount} events · ${monthLabel(month)}`, href: "/finance/ledger" },
      ],
    },
    {
      id: "chief-approvals",
      title: "Approvals",
      subtitle: "Change requests awaiting a Chief Admin decision (spec §17).",
      href: "/administration/approvals",
      kpis: [
        { label: "Pending", value: `${approvalCounts.PENDING ?? 0}`, sub: "awaiting decision", href: "/administration/approvals" },
        { label: "Approved", value: `${approvalCounts.APPROVED ?? 0}`, sub: "all time", href: "/administration/approvals" },
        { label: "Rejected", value: `${approvalCounts.REJECTED ?? 0}`, sub: "all time", href: "/administration/approvals" },
      ],
      items: pending.map((r) => ({
        label: `${String(r.record_type ?? "?")} — ${String(r.field ?? "")}`,
        detail: `${String(r.old_value ?? "")} → ${String(r.new_value ?? "")} · requested by ${String(r.requested_by_name ?? r.requested_by_id ?? "?")}`,
        href: "/administration/approvals",
        tone: "warn" as const,
      })),
    },
    {
      id: "chief-expiry",
      title: "Expiry alerts — all registers",
      subtitle: "Employee, company and equipment documents by 30-day expiry state.",
      href: "/hr/documents/monthly",
      kpis: [
        { label: "Documents tracked", value: `${allExpiry.length}`, sub: "employee + company + equipment", href: "/hr/documents/monthly" },
        { label: "Expired", value: `${expiredAll}`, sub: "past expiry date", href: "/hr/documents" },
        { label: "Urgent", value: `${urgentAll}`, sub: "0–7 days left", href: "/hr/documents" },
        { label: "Expiring soon", value: `${soonAll}`, sub: "8–30 days left", href: "/hr/documents" },
      ],
    },
    {
      id: "chief-audit",
      title: "Audit activity",
      subtitle: "The append-only audit trail — every action with the real actor name.",
      href: "/administration/audit",
      kpis: [
        { label: "Audit events", value: `${num(auditTotal)}`, sub: "all time", href: "/administration/audit" },
        { label: "This month", value: `${num(auditMonth)}`, sub: monthLabel(month), href: "/administration/audit/monthly" },
        { label: "Actors", value: `${actors}`, sub: "distinct users in the trail", href: "/administration/audit" },
      ],
    },
  ];
}

/** The dashboard for one role — server-side filtering: the returned
 *  sections are ONLY the ones this role may see. Chief Admin sees the
 *  HR, Finance and Admin sections plus the Chief Admin sections. */
export async function dashboardForRole(role: Role, user: { name: string; username: string }): Promise<DashboardData> {
  const month = currentMonth();
  const db = getDb();
  // The four section groups are independent — run them concurrently
  // (Chunk 14 fix: they ran one after another, so the dashboard issued
  // 132 sequential queries and took 75s against the remote database).
  // Order of the returned sections is unchanged: HR, Finance, Admin,
  // Chief Admin.
  const [hr, fin, adm, chief, countRows, recentActivity] = await Promise.all([
    (role === "HR" || role === "CHIEF_ADMIN") ? hrSections(month) : Promise.resolve([] as DashboardSection[]),
    (role === "FINANCE" || role === "CHIEF_ADMIN") ? financeSections(month) : Promise.resolve([] as DashboardSection[]),
    (role === "ADMIN" || role === "CHIEF_ADMIN") ? adminSections(month) : Promise.resolve([] as DashboardSection[]),
    role === "CHIEF_ADMIN" ? chiefSections(month) : Promise.resolve([] as DashboardSection[]),
    Promise.all([
      db.prepare("SELECT COUNT(*) AS n FROM companies").get(),
      db.prepare("SELECT COUNT(*) AS n FROM projects").get(),
      db.prepare("SELECT COUNT(*) AS n FROM users WHERE status='ACTIVE'").get(),
      db.prepare("SELECT COUNT(*) AS n FROM approval_requests WHERE status='PENDING'").get(),
      db.prepare("SELECT COUNT(*) AS n FROM audit_events").get(),
    ]) as Promise<{ n: number }[]>,
    db.prepare("SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 6").all() as Promise<Record<string, unknown>[]>,
  ]);
  const sections: DashboardSection[] = [...hr, ...fin, ...adm, ...chief];
  const counts = {
    companies: countRows[0].n,
    projects: countRows[1].n,
    users: countRows[2].n,
    pendingApprovals: countRows[3].n,
    auditEvents: countRows[4].n,
  };
  return { role, user, month, monthLabel: monthLabel(month), sections, counts, recentActivity };
}
