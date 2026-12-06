// Payroll helpers (Chunk 2, spec §6.2–§6.3, §7.4).
// One shared module used by every attendance / salary / payroll API route
// and the payroll export, so the formulas live in exactly one place — no
// route re-implements them.
//
// Formulas (spec §6.2):
//   Daily absence deduction = Base Salary ÷ 30 per absent day.
//   Net = Base − Absence + Overtime + Friday Duty + Watchman Duty
//         − Advance Recovery − Other Deductions.
//   Watchman as double duty = SAR 1,200 fixed (not Base-based, spec §6.1).
//
// Money for duties (spec §6.2): HR records that a duty occurred; Finance
// enters the money rate/amount later. So each duty carries an optional
// Finance-entered amount, and the run falls back to a spec default only
// where the spec defines one:
//   - Friday duty: spec §6.1 "Additional pay based on Base Salary ÷ days
//     of the month" → default Base ÷ 30 per Friday duty day.
//   - Watchman (single) duty: open amount; no spec default, so an
//     unpriced single watchman day counts SAR 0 and is flagged unpriced.
//   - Watchman double duty: SAR 1,200 fixed per day (spec §6.1).
//   - Overtime: open amount/rate (spec §6.1 "fixed or hourly; open
//     amount/rate"); an unpriced overtime entry counts SAR 0 and is
//     flagged unpriced.
//
// Advances (spec §7.4): a run recovers the FULL remaining balance of each
// open advance dated on or before the run month-end. A partial / monthly
// recovery schedule is not in the spec and is deferred — see
// chunks/02-attendance-payroll.md.
// Deductions (spec §6.2): deductions dated inside the run month are
// applied to that run. Both are tied to exactly one run
// (recovered_in_run_id / applied_in_run_id), and a recompute first
// releases that run's applications, so no amount is ever recovered or
// applied twice.
import { getDb, cuid, nowIso } from "./db";

export const WATCHMAN_DOUBLE_DUTY_AMOUNT = 1200;
export const PAYROLL_DAYS_IN_MONTH = 30;

/** Round money to 2 decimals (halalas). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** "YYYY-MM" → { year, month, start: "YYYY-MM-01", end: "YYYY-MM-DD" }. */
export function monthRange(month: string): { year: number; month: number; start: string; end: string } {
  const [y, m] = month.split("-").map(Number);
  const endDay = new Date(y, m, 0).getDate();
  return { year: y, month: m, start: `${month}-01`, end: `${month}-${String(endDay).padStart(2, "0")}` };
}

export function isValidMonth(month: string): boolean {
  const m = monthRange(month);
  return /^\d{4}-\d{2}$/.test(month) && Number.isFinite(m.year) && m.month >= 1 && m.month <= 12;
}

export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export interface SalaryProfileRow {
  id: string;
  employee_id: string;
  base_salary: number;
  effective_from: string | null;
  updated_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export async function getSalaryProfile(employeeId: string): Promise<SalaryProfileRow | undefined> {
  return await getDb().prepare("SELECT * FROM salary_profiles WHERE employee_id = ?").get(employeeId) as
    | SalaryProfileRow
    | undefined;
}

/** Insert or update a salary profile. The caller writes the audit entry
 *  and the SALARY_CHANGE employee-history entry. */
export async function setSalaryProfile(employeeId: string, baseSalary: number, effectiveFrom: string | null, updatedById: string | null): Promise<SalaryProfileRow> {
  const db = getDb();
  const now = nowIso();
  const existing = await getSalaryProfile(employeeId);
  if (existing) {
    await db.prepare("UPDATE salary_profiles SET base_salary = ?, effective_from = ?, updated_by_id = ?, updated_at = ? WHERE employee_id = ?").run(
      baseSalary, effectiveFrom, updatedById, now, employeeId
    );
  } else {
    await db.prepare(
      "INSERT INTO salary_profiles (id, employee_id, base_salary, effective_from, updated_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
    ).run(cuid(), employeeId, baseSalary, effectiveFrom, updatedById, now, now);
  }
  return (await getSalaryProfile(employeeId))!;
}

export interface AttendanceRow {
  id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string | null;
  project_id: string | null;
  project_name: string | null;
  work_date: string;
  status: string;
  overtime_hours: number;
  friday_duty: number;
  watchman_duty: number;
  watchman_double: number;
  overtime_amount: number | null;
  friday_amount: number | null;
  watchman_amount: number | null;
  comment: string | null;
  entered_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const ATTENDANCE_SELECT = `
  a.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  p.name AS project_name
  FROM employee_attendance a
  LEFT JOIN employees e ON e.id = a.employee_id
  LEFT JOIN projects p ON p.id = a.project_id
`;

export async function getAttendance(id: string): Promise<AttendanceRow | undefined> {
  return await getDb().prepare(`SELECT ${ATTENDANCE_SELECT} WHERE a.id = ?`).get(id) as unknown as AttendanceRow | undefined;
}

export interface MonthlyAttendanceTotals {
  employeeId: string;
  employeeCode: string | null;
  employeeName: string | null;
  presentDays: number;
  absentDays: number;
  attendanceRate: number | null; // null when no attendance recorded at all
  overtimeHours: number;
  overtimeAmount: number;
  fridayDuties: number;
  fridayAmount: number;
  watchmanDuties: number;
  watchmanDoubleDays: number;
  watchmanAmount: number;
  unpricedOvertimeHours: number; // OT hours with no Finance-entered amount yet
  unpricedWatchmanDays: number; // single watchman days with no amount yet
}

/** Monthly totals for one employee, from the raw attendance rows. The
 *  base salary is needed only for the Friday-duty default (Base ÷ 30). */
export async function monthlyAttendanceTotals(employeeId: string, month: string, baseSalary: number): Promise<MonthlyAttendanceTotals> {
  const { start, end } = monthRange(month);
  const rows = await getDb()
    .prepare("SELECT * FROM employee_attendance WHERE employee_id = ? AND work_date >= ? AND work_date <= ?")
    .all(employeeId, start, end) as unknown as AttendanceRow[];
  const emp = await getDb().prepare("SELECT employee_code, full_name FROM employees WHERE id = ?").get(employeeId) as
    | { employee_code: string; full_name: string }
    | undefined;
  let presentDays = 0, absentDays = 0, overtimeHours = 0, overtimeAmount = 0;
  let fridayDuties = 0, fridayAmount = 0, watchmanDuties = 0, watchmanDoubleDays = 0, watchmanAmount = 0;
  let unpricedOvertimeHours = 0, unpricedWatchmanDays = 0;
  for (const r of rows) {
    if (r.status === "PRESENT") presentDays += 1;
    else if (r.status === "ABSENT") absentDays += 1;
    overtimeHours += r.overtime_hours || 0;
    if (r.overtime_hours > 0) {
      if (r.overtime_amount !== null && r.overtime_amount !== undefined) overtimeAmount += r.overtime_amount;
      else unpricedOvertimeHours += r.overtime_hours;
    }
    if (r.friday_duty === 1) {
      fridayDuties += 1;
      fridayAmount += r.friday_amount !== null && r.friday_amount !== undefined ? r.friday_amount : round2(baseSalary / PAYROLL_DAYS_IN_MONTH);
    }
    const isWatchman = r.watchman_duty === 1 || r.watchman_double === 1;
    if (isWatchman) {
      watchmanDuties += 1;
      if (r.watchman_double === 1) {
        watchmanDoubleDays += 1;
        watchmanAmount += WATCHMAN_DOUBLE_DUTY_AMOUNT;
      } else if (r.watchman_amount !== null && r.watchman_amount !== undefined) {
        watchmanAmount += r.watchman_amount;
      } else {
        unpricedWatchmanDays += 1;
      }
    }
  }
  const recorded = presentDays + absentDays;
  return {
    employeeId,
    employeeCode: emp?.employee_code ?? null,
    employeeName: emp?.full_name ?? null,
    presentDays,
    absentDays,
    attendanceRate: recorded === 0 ? null : round2((presentDays / recorded) * 100),
    overtimeHours: round2(overtimeHours),
    overtimeAmount: round2(overtimeAmount),
    fridayDuties,
    fridayAmount: round2(fridayAmount),
    watchmanDuties,
    watchmanDoubleDays,
    watchmanAmount: round2(watchmanAmount),
    unpricedOvertimeHours: round2(unpricedOvertimeHours),
    unpricedWatchmanDays,
  };
}

export interface PayrollLineInput {
  baseSalary: number;
  totals: MonthlyAttendanceTotals;
  advanceRecovery: number;
  otherDeductions: number;
}

export interface PayrollLineComputed {
  baseSalary: number;
  presentDays: number;
  absentDays: number;
  overtimeHours: number;
  overtimeAmount: number;
  fridayDuties: number;
  fridayAmount: number;
  watchmanDuties: number;
  watchmanDoubleDays: number;
  watchmanAmount: number;
  absenceDeduction: number;
  advanceRecovery: number;
  otherDeductions: number;
  netSalary: number;
}

/** The spec §6.2 formula, in one place. Verified against the spec worked
 *  example (Base 3,000, 2 absent, OT 60, Friday 100, Watchman 75, advance
 *  250, deduction 30 → Net 2,755) by tests/chunk-2. */
export function computePayrollLine(input: PayrollLineInput): PayrollLineComputed {
  const baseSalary = round2(input.baseSalary);
  const t = input.totals;
  const absenceDeduction = round2((baseSalary / PAYROLL_DAYS_IN_MONTH) * t.absentDays);
  const netSalary = round2(
    baseSalary - absenceDeduction + t.overtimeAmount + t.fridayAmount + t.watchmanAmount - input.advanceRecovery - input.otherDeductions
  );
  return {
    baseSalary,
    presentDays: t.presentDays,
    absentDays: t.absentDays,
    overtimeHours: t.overtimeHours,
    overtimeAmount: t.overtimeAmount,
    fridayDuties: t.fridayDuties,
    fridayAmount: t.fridayAmount,
    watchmanDuties: t.watchmanDuties,
    watchmanDoubleDays: t.watchmanDoubleDays,
    watchmanAmount: t.watchmanAmount,
    absenceDeduction,
    advanceRecovery: round2(input.advanceRecovery),
    otherDeductions: round2(input.otherDeductions),
    netSalary,
  };
}

export interface PayrollLineRow {
  id: string;
  run_id: string;
  employee_id: string;
  employee_code: string | null;
  employee_name: string | null;
  base_salary: number;
  present_days: number;
  absent_days: number;
  overtime_hours: number;
  overtime_amount: number;
  friday_duties: number;
  friday_amount: number;
  watchman_duties: number;
  watchman_double_days: number;
  watchman_amount: number;
  absence_deduction: number;
  advance_recovery: number;
  other_deductions: number;
  net_salary: number;
  created_at: string;
  updated_at: string;
}

export const PAYROLL_LINE_SELECT = `
  l.*, e.full_name AS employee_name, e.employee_code AS employee_code
  FROM payroll_lines l
  LEFT JOIN employees e ON e.id = l.employee_id
`;

export async function getPayrollLines(runId: string): Promise<PayrollLineRow[]> {
  return await getDb().prepare(`SELECT ${PAYROLL_LINE_SELECT} WHERE l.run_id = ? ORDER BY e.employee_code`).all(runId) as unknown as PayrollLineRow[];
}

export async function getPayrollLine(runId: string, employeeId: string): Promise<PayrollLineRow | undefined> {
  return await getDb().prepare(`SELECT ${PAYROLL_LINE_SELECT} WHERE l.run_id = ? AND l.employee_id = ?`).get(runId, employeeId) as unknown as PayrollLineRow | undefined;
}

/**
 * (Re)compute every line of a run. Idempotent: first releases this run's
 * advance recoveries and deduction applications (so a recompute never
 * recovers or applies the same amount twice), deletes the old lines, then
 * recomputes from current attendance / salaries / advances / deductions.
 * Lines are written for every non-EXIT employee of the run's company —
 * a monthly salary slip exists even for an employee with no attendance
 * recorded that month (base salary, zero attendance).
 */
export async function computeRun(runId: string): Promise<PayrollLineRow[]> {
  const db = getDb();
  const run = await db.prepare("SELECT * FROM payroll_runs WHERE id = ?").get(runId) as
    | { id: string; company_id: string; month: number; year: number }
    | undefined;
  if (!run) throw new Error(`Payroll run not found: ${runId}`);
  const month = `${run.year}-${String(run.month).padStart(2, "0")}`;
  const { end } = monthRange(month);
  const now = nowIso();

  // Release this run's applications first (recompute idempotency).
  await db.prepare("UPDATE employee_advances SET recovered_amount = 0, status = 'OPEN', recovered_in_run_id = NULL, updated_at = ? WHERE recovered_in_run_id = ?").run(now, runId);
  await db.prepare("UPDATE employee_deductions SET applied_in_run_id = NULL, updated_at = ? WHERE applied_in_run_id = ?").run(now, runId);
  await db.prepare("DELETE FROM payroll_lines WHERE run_id = ?").run(runId);

  const employees = await db
    .prepare("SELECT id FROM employees WHERE company_id = ? AND status != 'EXIT' ORDER BY employee_code")
    .all(run.company_id) as { id: string }[];
  for (const emp of employees) {
    const baseSalary = (await getSalaryProfile(emp.id))?.base_salary ?? 0;
    const totals = await monthlyAttendanceTotals(emp.id, month, baseSalary);

    // Advances: full remaining balance of every open advance dated on or
    // before the run month-end is recovered by this run.
    const advances = await db
      .prepare("SELECT id, amount, recovered_amount FROM employee_advances WHERE employee_id = ? AND status != 'RECOVERED' AND advance_date <= ?")
      .all(emp.id, end) as { id: string; amount: number; recovered_amount: number }[];
    let advanceRecovery = 0;
    for (const a of advances) {
      const remaining = round2(a.amount - (a.recovered_amount || 0));
      if (remaining <= 0) continue;
      advanceRecovery += remaining;
      await db.prepare("UPDATE employee_advances SET recovered_amount = ?, status = 'RECOVERED', recovered_in_run_id = ?, updated_at = ? WHERE id = ?").run(
        round2(a.amount), runId, now, a.id
      );
    }

    // Deductions: those dated inside the run month, not yet applied.
    const deductions = await db
      .prepare("SELECT id, amount FROM employee_deductions WHERE employee_id = ? AND applied_in_run_id IS NULL AND deduction_date >= ? AND deduction_date <= ?")
      .all(emp.id, monthRange(month).start, end) as { id: string; amount: number }[];
    let otherDeductions = 0;
    for (const d of deductions) {
      otherDeductions += d.amount;
      await db.prepare("UPDATE employee_deductions SET applied_in_run_id = ?, updated_at = ? WHERE id = ?").run(runId, now, d.id);
    }

    const line = computePayrollLine({ baseSalary, totals, advanceRecovery: round2(advanceRecovery), otherDeductions: round2(otherDeductions) });
    await db.prepare(
      `INSERT INTO payroll_lines (id, run_id, employee_id, base_salary, present_days, absent_days,
         overtime_hours, overtime_amount, friday_duties, friday_amount, watchman_duties, watchman_double_days,
         watchman_amount, absence_deduction, advance_recovery, other_deductions, net_salary, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      cuid(), runId, emp.id, line.baseSalary, line.presentDays, line.absentDays, line.overtimeHours,
      line.overtimeAmount, line.fridayDuties, line.fridayAmount, line.watchmanDuties, line.watchmanDoubleDays,
      line.watchmanAmount, line.absenceDeduction, line.advanceRecovery, line.otherDeductions, line.netSalary, now, now
    );
  }
  return await getPayrollLines(runId);
}

/** Salary CSV format (designed in Chunk 2 — no existing format was
 *  supplied, spec §15). One row per employee per run. Money in SAR. */
export const SALARY_CSV_COLUMNS = [
  "Employee ID",
  "Employee Name",
  "Month",
  "Base Salary (SAR)",
  "Present Days",
  "Absent Days",
  "Attendance Rate %",
  "Overtime Hours",
  "Overtime (SAR)",
  "Friday Duties",
  "Friday Duty (SAR)",
  "Watchman Duties",
  "Watchman Duty (SAR)",
  "Absence Deduction (SAR)",
  "Advance Recovery (SAR)",
  "Other Deductions (SAR)",
  "Net Salary (SAR)",
] as const;

export function salaryCsvRow(line: PayrollLineRow, monthLabel: string): Record<string, unknown> {
  const rate = line.present_days + line.absent_days === 0 ? "" : round2((line.present_days / (line.present_days + line.absent_days)) * 100);
  return {
    "Employee ID": line.employee_code,
    "Employee Name": line.employee_name,
    Month: monthLabel,
    "Base Salary (SAR)": line.base_salary,
    "Present Days": line.present_days,
    "Absent Days": line.absent_days,
    "Attendance Rate %": rate,
    "Overtime Hours": line.overtime_hours,
    "Overtime (SAR)": line.overtime_amount,
    "Friday Duties": line.friday_duties,
    "Friday Duty (SAR)": line.friday_amount,
    "Watchman Duties": line.watchman_duties,
    "Watchman Duty (SAR)": line.watchman_amount,
    "Absence Deduction (SAR)": line.absence_deduction,
    "Advance Recovery (SAR)": line.advance_recovery,
    "Other Deductions (SAR)": line.other_deductions,
    "Net Salary (SAR)": line.net_salary,
  };
}

/** Attendance CSV format (designed in Chunk 8 — no existing format was
 *  supplied, spec §15). One row per attendance day. */
export const ATTENDANCE_CSV_COLUMNS = [
  "Date",
  "Employee ID",
  "Employee Name",
  "Project",
  "Status",
  "Overtime Hours",
  "Overtime (SAR)",
  "Friday Duty",
  "Friday Duty (SAR)",
  "Watchman Duty",
  "Watchman Duty (SAR)",
] as const;

export function attendanceCsvRow(r: AttendanceRow): Record<string, unknown> {
  return {
    Date: r.work_date,
    "Employee ID": r.employee_code,
    "Employee Name": r.employee_name,
    Project: r.project_name ?? "Company level",
    Status: r.status === "PRESENT" ? "Present" : "Absent",
    "Overtime Hours": r.overtime_hours,
    "Overtime (SAR)": r.overtime_amount ?? "",
    "Friday Duty": r.friday_duty === 1 ? "Yes" : "No",
    "Friday Duty (SAR)": r.friday_amount ?? "",
    "Watchman Duty": r.watchman_double === 1 ? "Double" : r.watchman_duty === 1 ? "Yes" : "No",
    "Watchman Duty (SAR)": r.watchman_amount ?? "",
  };
}

/** Worker-advance CSV format (designed in Chunk 8, spec §15). One row
 *  per advance; Outstanding = Amount − Recovered. */
export const ADVANCE_CSV_COLUMNS = [
  "Employee ID",
  "Employee Name",
  "Advance Date",
  "Amount (SAR)",
  "Recovered (SAR)",
  "Outstanding (SAR)",
  "Status",
  "Reference",
  "Reason",
] as const;

export interface AdvanceCsvInput {
  employee_code: string | null;
  employee_name: string | null;
  advance_date: string;
  amount: number;
  recovered_amount: number;
  status: string;
  reference: string | null;
  reason: string | null;
}

export function advanceCsvRow(a: AdvanceCsvInput): Record<string, unknown> {
  return {
    "Employee ID": a.employee_code,
    "Employee Name": a.employee_name,
    "Advance Date": a.advance_date,
    "Amount (SAR)": a.amount,
    "Recovered (SAR)": a.recovered_amount,
    "Outstanding (SAR)": round2(a.amount - a.recovered_amount),
    Status: a.status,
    Reference: a.reference ?? "",
    Reason: a.reason ?? "",
  };
}

/** Deduction CSV format (designed in Chunk 8, spec §15). One row per
 *  deduction; Applied = the payroll run it was recovered in, if any. */
export const DEDUCTION_CSV_COLUMNS = [
  "Employee ID",
  "Employee Name",
  "Deduction Type",
  "Deduction Date",
  "Amount (SAR)",
  "Applied In Run",
  "Reference",
  "Reason",
] as const;

export interface DeductionCsvInput {
  employee_code: string | null;
  employee_name: string | null;
  deduction_type_label: string | null;
  deduction_date: string;
  amount: number;
  applied_in_run_id: string | null;
  reference: string | null;
  reason: string | null;
}

export function deductionCsvRow(d: DeductionCsvInput): Record<string, unknown> {
  return {
    "Employee ID": d.employee_code,
    "Employee Name": d.employee_name,
    "Deduction Type": d.deduction_type_label ?? "",
    "Deduction Date": d.deduction_date,
    "Amount (SAR)": d.amount,
    "Applied In Run": d.applied_in_run_id ? "Yes" : "No",
    Reference: d.reference ?? "",
    Reason: d.reason ?? "",
  };
}

/** "Dec 2026" from a "YYYY-MM" string — same timezone-proof lookup as the
 *  expiry timeline (never format a Date, or the month shifts east of
 *  Riyadh). */
export const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function monthLabel(month: string): string {
  const [y, m] = month.split("-");
  return `${MONTH_SHORT[Number(m) - 1] || ""} ${y}`;
}
