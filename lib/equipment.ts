// Equipment helpers (Chunk 4, spec §9–§11).
// One shared module used by every equipment / attendance / timesheet /
// vendor API route and the equipment exports, so cost, utilisation and
// vendor-account math live in exactly one place — no route re-implements
// them.
//
// Formulas (spec §10–§11):
//   Rented monthly: effective cost per used day = Monthly Rent ÷ used days
//     (spec example: 57,000 ÷ 20 = 2,850). The monthly rent itself does not
//     change with utilisation — only the cost of each productive day does.
//   Rented daily: daily rate × billable days.
//   Timesheets show the non-VAT amount first, then the VAT details
//     (spec §10): base (non-VAT), VAT rate, VAT amount, total.
//   Company-owned: daily internal cost = Monthly Internal Cost ÷ 30;
//     idle expense = daily cost × idle days (spec example: 30,000 ÷ 30 =
//     1,000/day; 8 idle days → 8,000). Idle time is an internal expense,
//     NOT a loss, and is EXCLUDED from the Expense report (it is never
//     written to the expenses table).
//   Utilisation = Used ÷ (Used + Idle + Down). Off-hire days are excluded:
//     the asset was not on hire, so it was neither used nor idle.
//   Vendor account (spec §10.3 example: 57,000 − 4,000 − 2,000 = 51,000):
//     Payable = Gross rent − Deductions applied (that month) − Prior
//     advances. Paid is recorded per month; Balance = Payable − Paid.
//
// Attendance status classification (spec §9.2): each EQUIPMENT_STATUS
// Master Data value is configured as Used / Not Used / Billable /
// Non-Billable / Idle (Expense). The classification lives in the value's
// `code` field (Chief Admin sets it in Master Data — the API accepts
// `code` on create/patch); the seed fills the codes for the 7 seeded
// statuses, and the label map below is the fallback for values with no
// code yet. Classes:
//   USED — used for the day, billable (Present / Working).
//   USED_NON_BILLABLE — used for the day, not billable.
//   IDLE — not used; creates an idle expense day (Absent / Idle).
//   DOWN — not used; breakdown / maintenance (other).
//   OFF_HIRE — not joined / off-hire; excluded from utilisation.
import { getDb, cuid, nowIso } from "./db";
import { round2, monthRange, isValidMonth, isValidDate, monthLabel } from "./payroll";
import { expiryState, type ExpiryState } from "./expiry";

export { round2, monthRange, isValidMonth, isValidDate, monthLabel };

export const EQUIPMENT_DAYS_IN_MONTH = 30;
export const DEFAULT_EQUIPMENT_VAT_RATE = 15;

export type StatusClass = "USED" | "USED_NON_BILLABLE" | "IDLE" | "DOWN" | "OFF_HIRE";
export const STATUS_CLASSES: StatusClass[] = ["USED", "USED_NON_BILLABLE", "IDLE", "DOWN", "OFF_HIRE"];

export const STATUS_CLASS_LABELS: Record<StatusClass, string> = {
  USED: "Used (billable)",
  USED_NON_BILLABLE: "Used (non-billable)",
  IDLE: "Not used — idle expense",
  DOWN: "Not used — down (other)",
  OFF_HIRE: "Not joined / off-hire",
};

/** Fallback classification by label, used only when a status has no
 *  `code` set. The seed writes these as codes (see seedEquipmentData). */
export const DEFAULT_STATUS_CLASS: Record<string, StatusClass> = {
  Present: "USED",
  Absent: "IDLE",
  Idle: "IDLE",
  Breakdown: "DOWN",
  Maintenance: "DOWN",
  "Not Joined": "OFF_HIRE",
  "Off-Hire": "OFF_HIRE",
};

export function classifyStatus(row: { code?: string | null; label?: string | null }): StatusClass {
  if (row.code && (STATUS_CLASSES as string[]).includes(row.code)) return row.code as StatusClass;
  if (row.label && DEFAULT_STATUS_CLASS[row.label]) return DEFAULT_STATUS_CLASS[row.label];
  return "DOWN"; // "Other (configurable)" — counts as down until classified
}

export interface EquipmentRow {
  id: string;
  equipment_code: string;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  vendor_id: string | null;
  vendor_name: string | null;
  ownership: string;
  type_id: string;
  type_label: string | null;
  registration_no: string | null;
  capacity: string | null;
  make: string | null;
  model: string | null;
  operator_name: string | null;
  operator_contact: string | null;
  operator_iqama: string | null;
  operator_licence_no: string | null;
  operator_licence_expiry: string | null;
  rate_basis: string;
  monthly_rate: number | null;
  daily_rate: number | null;
  internal_monthly_cost: number | null;
  vat_rate: number | null;
  external_rental: number;
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const EQUIPMENT_SELECT = `
  e.*, c.name AS company_name, p.name AS project_name,
  v.name AS vendor_name, t.label AS type_label
  FROM equipment e
  LEFT JOIN companies c ON c.id = e.company_id
  LEFT JOIN projects p ON p.id = e.project_id
  LEFT JOIN vendors v ON v.id = e.vendor_id
  LEFT JOIN master_list_values t ON t.id = e.type_id
`;

export async function getEquipment(id: string): Promise<EquipmentRow | undefined> {
  return await getDb().prepare(`SELECT ${EQUIPMENT_SELECT} WHERE e.id = ?`).get(id) as unknown as EquipmentRow | undefined;
}

export async function listEquipment(filters: { companyId?: string; projectId?: string; vendorId?: string; ownership?: string } = {}): Promise<EquipmentRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number | null)[] = [];
  if (filters.companyId) { where.push("e.company_id = ?"); params.push(filters.companyId); }
  if (filters.projectId) { where.push("e.project_id = ?"); params.push(filters.projectId); }
  if (filters.vendorId) { where.push("e.vendor_id = ?"); params.push(filters.vendorId); }
  if (filters.ownership) { where.push("e.ownership = ?"); params.push(filters.ownership); }
  const sql = `SELECT ${EQUIPMENT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY e.equipment_code`;
  return await db.prepare(sql).all(...params) as unknown as EquipmentRow[];
}

/** Next equipment code (EQ-0001, …) from the highest existing number. */
export async function nextEquipmentCode(): Promise<string> {
  const rows = await getDb().prepare("SELECT equipment_code FROM equipment").all() as { equipment_code: string }[];
  let max = 0;
  for (const r of rows) {
    const n = Number((r.equipment_code || "").replace(/^EQ-0*/, ""));
    if (Number.isFinite(n) && n > max) max = n;
  }
  return `EQ-${String(max + 1).padStart(4, "0")}`;
}

export interface EquipmentAllocationRow {
  id: string;
  equipment_id: string;
  project_id: string | null;
  project_name: string | null;
  allocated_from: string;
  allocated_to: string | null;
  notes: string | null;
  created_at: string;
}

export async function getAllocations(equipmentId: string): Promise<EquipmentAllocationRow[]> {
  return await getDb()
    .prepare(
      `SELECT a.*, p.name AS project_name FROM equipment_allocations a
       LEFT JOIN projects p ON p.id = a.project_id
       WHERE a.equipment_id = ? ORDER BY a.allocated_from DESC, a.created_at DESC`
    )
    .all(equipmentId) as unknown as EquipmentAllocationRow[];
}

/**
 * Transfer equipment to a project (or back to company level, projectId
 * null). Closes the current allocation row and opens a new one; the
 * equipment record itself is never duplicated. The caller writes the
 * audit entry. `fromDate` defaults to today (YYYY-MM-DD).
 */
export async function transferEquipment(equipmentId: string, projectId: string | null, fromDate: string, notes: string | null, actorId: string | null): Promise<void> {
  const db = getDb();
  const now = nowIso();
  await db.prepare("UPDATE equipment_allocations SET allocated_to = ? WHERE equipment_id = ? AND allocated_to IS NULL").run(fromDate, equipmentId);
  await db.prepare(
    `INSERT INTO equipment_allocations (id, equipment_id, project_id, allocated_from, allocated_to, notes, created_by_id, created_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?)`
  ).run(cuid(), equipmentId, projectId, fromDate, notes, actorId, now);
  await db.prepare("UPDATE equipment SET project_id = ?, updated_at = ? WHERE id = ?").run(projectId, now, equipmentId);
}

export interface EquipmentDocumentRow {
  id: string;
  equipment_id: string;
  document_type_id: string;
  document_type_label: string | null;
  document_number: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  file_id: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  /** Expiry state from the Chunk 1 engine (30-day alerts); null when the
   *  document has no expiry date. */
  expiry_state: ExpiryState | null;
}

export async function getEquipmentDocuments(equipmentId: string, activeOnly = true): Promise<EquipmentDocumentRow[]> {
  const rows = await getDb()
    .prepare(
      `SELECT d.*, t.label AS document_type_label FROM equipment_documents d
       LEFT JOIN master_list_values t ON t.id = d.document_type_id
       WHERE d.equipment_id = ? ${activeOnly ? "AND d.is_active = 1" : ""} ORDER BY d.expiry_date, d.created_at`
    )
    .all(equipmentId) as unknown as EquipmentDocumentRow[];
  for (const r of rows) r.expiry_state = r.expiry_date ? expiryState(r.expiry_date) : null;
  return rows;
}

/** Compliance summary for the register: active documents + how many are
 *  expiring soon / urgent / expired (30-day engine, spec §5.3). */
export async function equipmentCompliance(equipmentId: string): Promise<{ documents: EquipmentDocumentRow[]; expiringSoon: number; urgent: number; expired: number }> {
  const documents = await getEquipmentDocuments(equipmentId, true);
  let expiringSoon = 0, urgent = 0, expired = 0;
  for (const d of documents) {
    if (d.expiry_state === "Expiring Soon") expiringSoon += 1;
    else if (d.expiry_state === "Urgent" || d.expiry_state === "Expires Today") urgent += 1;
    else if (d.expiry_state === "Expired") expired += 1;
  }
  return { documents, expiringSoon, urgent, expired };
}

// ---------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------

export interface EquipmentAttendanceRow {
  id: string;
  equipment_id: string;
  equipment_code: string | null;
  registration_no: string | null;
  project_id: string | null;
  project_name: string | null;
  work_date: string;
  status_id: string;
  status_label: string | null;
  status_code: string | null;
  status_class: StatusClass;
  comment: string | null;
  entered_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export const EQUIPMENT_ATTENDANCE_SELECT = `
  a.*, e.equipment_code AS equipment_code, e.registration_no AS registration_no,
  p.name AS project_name, s.label AS status_label, s.code AS status_code
  FROM equipment_attendance a
  LEFT JOIN equipment e ON e.id = a.equipment_id
  LEFT JOIN projects p ON p.id = a.project_id
  LEFT JOIN master_list_values s ON s.id = a.status_id
`;

function withClass(r: EquipmentAttendanceRow): EquipmentAttendanceRow {
  r.status_class = classifyStatus({ code: r.status_code, label: r.status_label });
  return r;
}

export async function getEquipmentAttendance(id: string): Promise<EquipmentAttendanceRow | undefined> {
  const row = await getDb().prepare(`SELECT ${EQUIPMENT_ATTENDANCE_SELECT} WHERE a.id = ?`).get(id) as unknown as EquipmentAttendanceRow | undefined;
  return row ? withClass(row) : undefined;
}

/** Attendance rows for a month (or all time), with the classified day
 *  type — the list the attendance register and the Chunk 8 export share. */
export async function listEquipmentAttendance(filters: { companyId?: string; equipmentId?: string; month?: string } = {}): Promise<EquipmentAttendanceRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("e.company_id = ?"); params.push(filters.companyId); }
  if (filters.equipmentId) { where.push("a.equipment_id = ?"); params.push(filters.equipmentId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("a.work_date >= ? AND a.work_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${EQUIPMENT_ATTENDANCE_SELECT}
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY a.work_date DESC, e.equipment_code`;
  return ((await db.prepare(sql).all(...params)) as unknown as EquipmentAttendanceRow[]).map(withClass);
}

export interface MonthlyEquipmentTotals {
  equipmentId: string;
  equipmentCode: string | null;
  registrationNo: string | null;
  usedDays: number; // USED + USED_NON_BILLABLE
  billableDays: number; // USED only
  idleDays: number; // IDLE
  downDays: number; // DOWN
  offHireDays: number; // OFF_HIRE
  recordedDays: number;
  utilisation: number | null; // Used ÷ (Used + Idle + Down) × 100
}

export async function monthlyEquipmentTotals(equipmentId: string, month: string): Promise<MonthlyEquipmentTotals> {
  const { start, end } = monthRange(month);
  const rows = await getDb()
    .prepare(
      `SELECT a.*, s.label AS status_label, s.code AS status_code
       FROM equipment_attendance a
       LEFT JOIN master_list_values s ON s.id = a.status_id
       WHERE a.equipment_id = ? AND a.work_date >= ? AND a.work_date <= ?`
    )
    .all(equipmentId, start, end) as unknown as { work_date: string; status_label: string | null; status_code: string | null }[];
  const eq = await getDb().prepare("SELECT equipment_code, registration_no FROM equipment WHERE id = ?").get(equipmentId) as
    | { equipment_code: string; registration_no: string | null }
    | undefined;
  let usedDays = 0, billableDays = 0, idleDays = 0, downDays = 0, offHireDays = 0;
  for (const r of rows) {
    const cls = classifyStatus({ code: r.status_code, label: r.status_label });
    if (cls === "USED") { usedDays += 1; billableDays += 1; }
    else if (cls === "USED_NON_BILLABLE") { usedDays += 1; }
    else if (cls === "IDLE") { idleDays += 1; }
    else if (cls === "DOWN") { downDays += 1; }
    else if (cls === "OFF_HIRE") { offHireDays += 1; }
  }
  let recordedDays = rows.length;
  // External rental (Chunk 7, spec §11): days covered by a recorded
  // external-rental income period count as utilised, not idle. A covered
  // day with no attendance record counts as used; a covered day recorded
  // Idle moves from idle to used. Breakdown/maintenance and off-hire
  // days are left alone, and external days are never billable to TAICON
  // (the income is recorded separately as money-in by Finance).
  const periods = await externalRentalPeriods(equipmentId);
  if (periods.length > 0) {
    const dayClass = new Map<string, StatusClass>();
    for (const r of rows) {
      const cls = classifyStatus({ code: r.status_code, label: r.status_label });
      const prev = dayClass.get(r.work_date);
      if (!prev || cls === "USED" || (cls === "USED_NON_BILLABLE" && prev !== "USED")) dayClass.set(r.work_date, cls);
    }
    for (let d = new Date(`${start}T00:00:00Z`); d <= new Date(`${end}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
      const day = d.toISOString().slice(0, 10);
      if (!periods.some((p) => day >= p.from && day <= p.to)) continue;
      const cls = dayClass.get(day);
      if (!cls) { usedDays += 1; recordedDays += 1; }
      else if (cls === "IDLE") { idleDays -= 1; usedDays += 1; }
    }
  }
  const counted = usedDays + idleDays + downDays;
  return {
    equipmentId,
    equipmentCode: eq?.equipment_code ?? null,
    registrationNo: eq?.registration_no ?? null,
    usedDays,
    billableDays,
    idleDays,
    downDays,
    offHireDays,
    recordedDays,
    utilisation: counted === 0 ? null : round2((usedDays / counted) * 100),
  };
}

export interface ExternalRentalPeriod {
  from: string; // rental_from, YYYY-MM-DD
  to: string; // rental_to, YYYY-MM-DD
}

/** Rental periods (from–to) for which external rental income was
 *  recorded for an equipment (Chunk 7, spec §11). Days in a period count
 *  as utilised, not idle — see monthlyEquipmentTotals above. Returns []
 *  when no external rental income has been recorded for the equipment. */
export async function externalRentalPeriods(equipmentId: string): Promise<ExternalRentalPeriod[]> {
  return await getDb()
    .prepare('SELECT rental_from AS "from", rental_to AS "to" FROM external_rental_income WHERE equipment_id = ? ORDER BY rental_from')
    .all(equipmentId) as unknown as ExternalRentalPeriod[];
}

// ---------------------------------------------------------------------------
// Timesheets
// ---------------------------------------------------------------------------

export interface TimesheetComputed {
  equipmentId: string;
  equipmentCode: string | null;
  registrationNo: string | null;
  ownership: string;
  rateBasis: string;
  month: string;
  usedDays: number;
  idleDays: number;
  downDays: number;
  offHireDays: number;
  billableDays: number;
  utilisation: number | null;
  /** Rented monthly: monthly rate. Rented daily: daily rate × billable
   *  days. Owned: daily internal cost × (used + idle) days. */
  baseAmount: number; // non-VAT — shown first on the timesheet (spec §10)
  vatRate: number | null;
  vatAmount: number;
  totalAmount: number;
  /** Rented monthly only; null when no used days. Owned: null. */
  effectiveCostPerUsedDay: number | null;
  /** Owned only: daily internal cost (monthly ÷ 30). */
  dailyInternalCost: number | null;
  /** Owned only: daily internal cost × idle days (spec §11). */
  idleExpense: number;
  /** Rented-out-externally flag — such days are recorded Present/Working
   *  and count as utilised, not idle (spec §11). */
  externalRental: boolean;
}

/** The live timesheet computation, in one place. Used by the timesheet
 *  list, the monthly view, the vendor account and the export — and by
 *  generateTimesheet() to write the snapshot row. */
export async function computeTimesheet(equipmentId: string, month: string): Promise<TimesheetComputed> {
  const eq = await getEquipment(equipmentId);
  if (!eq) throw new Error(`Equipment not found: ${equipmentId}`);
  const t = await monthlyEquipmentTotals(equipmentId, month);
  const out: TimesheetComputed = {
    equipmentId,
    equipmentCode: eq.equipment_code,
    registrationNo: eq.registration_no,
    ownership: eq.ownership,
    rateBasis: eq.rate_basis,
    month,
    usedDays: t.usedDays,
    idleDays: t.idleDays,
    downDays: t.downDays,
    offHireDays: t.offHireDays,
    billableDays: t.billableDays,
    utilisation: t.utilisation,
    baseAmount: 0,
    vatRate: null,
    vatAmount: 0,
    totalAmount: 0,
    effectiveCostPerUsedDay: null,
    dailyInternalCost: null,
    idleExpense: 0,
    externalRental: eq.external_rental === 1,
  };
  if (eq.ownership === "RENTAL") {
    const base = eq.rate_basis === "DAILY"
      ? round2((eq.daily_rate ?? 0) * t.billableDays)
      : round2(eq.monthly_rate ?? 0);
    const vatRate = eq.vat_rate ?? DEFAULT_EQUIPMENT_VAT_RATE;
    const vat = round2((base * vatRate) / 100);
    out.baseAmount = base;
    out.vatRate = vatRate;
    out.vatAmount = vat;
    out.totalAmount = round2(base + vat);
    out.effectiveCostPerUsedDay = t.usedDays > 0 ? round2(base / t.usedDays) : null;
  } else {
    const daily = round2((eq.internal_monthly_cost ?? 0) / EQUIPMENT_DAYS_IN_MONTH);
    out.dailyInternalCost = daily;
    out.baseAmount = round2(daily * (t.usedDays + t.idleDays));
    out.vatRate = null;
    out.vatAmount = 0;
    out.totalAmount = out.baseAmount;
    out.idleExpense = round2(daily * t.idleDays);
  }
  return out;
}

export interface TimesheetSnapshotRow extends TimesheetComputed {
  id: string;
  generated_by_id: string | null;
  created_at: string;
  updated_at: string;
}

/** Generate (or re-generate) the month-end snapshot for one equipment.
 *  Idempotent: re-generating overwrites the same (equipment, month) row,
 *  so a corrected attendance record is picked up by regenerating. */
export async function generateTimesheet(equipmentId: string, month: string, generatedById: string | null): Promise<TimesheetSnapshotRow> {
  const c = await computeTimesheet(equipmentId, month);
  const db = getDb();
  const now = nowIso();
  const existing = await db.prepare("SELECT id FROM equipment_timesheets WHERE equipment_id = ? AND month = ?").get(equipmentId, month) as { id: string } | undefined;
  if (existing) {
    await db.prepare(
      `UPDATE equipment_timesheets SET used_days=?, idle_days=?, down_days=?, off_hire_days=?, billable_days=?,
       utilisation=?, base_amount=?, vat_rate=?, vat_amount=?, total_amount=?, idle_expense=?, generated_by_id=?, updated_at=?
       WHERE id=?`
    ).run(
      c.usedDays, c.idleDays, c.downDays, c.offHireDays, c.billableDays, c.utilisation, c.baseAmount,
      c.vatRate, c.vatAmount, c.totalAmount, c.idleExpense, generatedById, now, existing.id
    );
    return (await getTimesheetSnapshot(existing.id))!;
  }
  const id = cuid();
  await db.prepare(
    `INSERT INTO equipment_timesheets (id, equipment_id, month, used_days, idle_days, down_days, off_hire_days,
       billable_days, utilisation, base_amount, vat_rate, vat_amount, total_amount, idle_expense, generated_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, equipmentId, month, c.usedDays, c.idleDays, c.downDays, c.offHireDays, c.billableDays,
    c.utilisation, c.baseAmount, c.vatRate, c.vatAmount, c.totalAmount, c.idleExpense, generatedById, now, now
  );
  return (await getTimesheetSnapshot(id))!;
}

export async function getTimesheetSnapshot(id: string): Promise<TimesheetSnapshotRow | undefined> {
  const row = await getDb()
    .prepare(
      `SELECT t.*, e.equipment_code AS equipment_code, e.registration_no AS registration_no,
       e.ownership AS ownership, e.rate_basis AS rate_basis, e.external_rental AS external_rental
       FROM equipment_timesheets t LEFT JOIN equipment e ON e.id = t.equipment_id WHERE t.id = ?`
    )
    .get(id) as unknown as Record<string, unknown> | undefined;
  if (!row) return undefined;
  return snapshotToComputed(row);
}

export async function getTimesheetSnapshotFor(equipmentId: string, month: string): Promise<TimesheetSnapshotRow | undefined> {
  const row = await getDb()
    .prepare(
      `SELECT t.*, e.equipment_code AS equipment_code, e.registration_no AS registration_no,
       e.ownership AS ownership, e.rate_basis AS rate_basis, e.external_rental AS external_rental
       FROM equipment_timesheets t LEFT JOIN equipment e ON e.id = t.equipment_id
       WHERE t.equipment_id = ? AND t.month = ?`
    )
    .get(equipmentId, month) as unknown as Record<string, unknown> | undefined;
  if (!row) return undefined;
  return snapshotToComputed(row);
}

function snapshotToComputed(row: Record<string, unknown>): TimesheetSnapshotRow {
  const base = Number(row.base_amount ?? 0);
  const used = Number(row.used_days ?? 0);
  return {
    id: String(row.id),
    equipmentId: String(row.equipment_id),
    equipmentCode: (row.equipment_code as string | null) ?? null,
    registrationNo: (row.registration_no as string | null) ?? null,
    ownership: String(row.ownership ?? ""),
    rateBasis: String(row.rate_basis ?? ""),
    month: String(row.month),
    usedDays: used,
    idleDays: Number(row.idle_days ?? 0),
    downDays: Number(row.down_days ?? 0),
    offHireDays: Number(row.off_hire_days ?? 0),
    billableDays: Number(row.billable_days ?? 0),
    utilisation: (row.utilisation as number | null) ?? null,
    baseAmount: base,
    vatRate: (row.vat_rate as number | null) ?? null,
    vatAmount: Number(row.vat_amount ?? 0),
    totalAmount: Number(row.total_amount ?? 0),
    effectiveCostPerUsedDay: used > 0 && String(row.ownership) === "RENTAL" ? round2(base / used) : null,
    dailyInternalCost: String(row.ownership) === "COMPANY_OWNED" && used + Number(row.idle_days ?? 0) > 0
      ? round2(base / (used + Number(row.idle_days ?? 0)))
      : null,
    idleExpense: Number(row.idle_expense ?? 0),
    externalRental: Number(row.external_rental ?? 0) === 1,
    generated_by_id: (row.generated_by_id as string | null) ?? null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

// ---------------------------------------------------------------------------
// Vendors
// ---------------------------------------------------------------------------

export interface VendorRow {
  id: string;
  company_id: string;
  company_name: string | null;
  name: string;
  contact_person: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  notes: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  equipment_count: number;
}

export async function getVendor(id: string): Promise<VendorRow | undefined> {
  return await getDb()
    .prepare(
      `SELECT v.*, c.name AS company_name, (SELECT COUNT(*) FROM equipment e WHERE e.vendor_id = v.id) AS equipment_count
       FROM vendors v LEFT JOIN companies c ON c.id = v.company_id WHERE v.id = ?`
    )
    .get(id) as unknown as VendorRow | undefined;
}

export async function listVendors(companyId?: string): Promise<VendorRow[]> {
  const db = getDb();
  const sql = `SELECT v.*, c.name AS company_name, (SELECT COUNT(*) FROM equipment e WHERE e.vendor_id = v.id) AS equipment_count
    FROM vendors v LEFT JOIN companies c ON c.id = v.company_id
    ${companyId ? "WHERE v.company_id = ?" : ""} ORDER BY v.name`;
  return (companyId ? await db.prepare(sql).all(companyId) : await db.prepare(sql).all()) as unknown as VendorRow[];
}

export interface VendorDeductionRow {
  id: string;
  vendor_id: string;
  vendor_name: string | null;
  equipment_id: string | null;
  equipment_code: string | null;
  registration_no: string | null;
  deduction_date: string;
  amount: number;
  applied_amount: number;
  remaining_amount: number;
  reason: string | null;
  reference: string | null;
  status: string;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

export const VENDOR_DEDUCTION_SELECT = `
  d.*, v.name AS vendor_name, e.equipment_code AS equipment_code, e.registration_no AS registration_no
  FROM vendor_deductions d
  LEFT JOIN vendors v ON v.id = d.vendor_id
  LEFT JOIN equipment e ON e.id = d.equipment_id
`;

export async function getVendorDeduction(id: string): Promise<VendorDeductionRow | undefined> {
  const row = await getDb().prepare(`SELECT ${VENDOR_DEDUCTION_SELECT} WHERE d.id = ?`).get(id) as unknown as VendorDeductionRow | undefined;
  if (row) row.remaining_amount = round2(row.amount - row.applied_amount);
  return row;
}

export async function listVendorDeductions(vendorId: string): Promise<VendorDeductionRow[]> {
  const rows = await getDb().prepare(`SELECT ${VENDOR_DEDUCTION_SELECT} WHERE d.vendor_id = ? ORDER BY d.deduction_date DESC, d.created_at DESC`).all(vendorId) as unknown as VendorDeductionRow[];
  for (const r of rows) r.remaining_amount = round2(r.amount - r.applied_amount);
  return rows;
}

/** Deduction lifecycle transitions (spec §10.3). APPLIED and CANCELLED
 *  are terminal. Applying money is a separate step (applyDeduction). */
export const DEDUCTION_TRANSITIONS: Record<string, string[]> = {
  RECORDED: ["PENDING", "CANCELLED"],
  PENDING: ["PARTIALLY_APPLIED", "APPLIED", "CANCELLED"],
  PARTIALLY_APPLIED: ["APPLIED", "CANCELLED"],
  APPLIED: [],
  CANCELLED: [],
};

/**
 * Apply part (or all) of a deduction against a rent month. The deduction
 * must be PENDING or PARTIALLY_APPLIED; the amount must not exceed the
 * remaining amount. Writes the application row and moves the status to
 * PARTIALLY_APPLIED or APPLIED. The caller writes the audit entry.
 */
export async function applyDeduction(deductionId: string, month: string, amount: number, appliedById: string | null): Promise<VendorDeductionRow> {
  const db = getDb();
  const d = await getVendorDeduction(deductionId);
  if (!d) throw new Error(`Deduction not found: ${deductionId}`);
  if (d.status !== "PENDING" && d.status !== "PARTIALLY_APPLIED") {
    throw new Error(`Deduction is ${d.status} and cannot be applied`);
  }
  const remaining = round2(d.amount - d.applied_amount);
  if (amount <= 0 || amount > remaining) {
    throw new Error(`Apply amount must be more than 0 and no more than the remaining SAR ${remaining}`);
  }
  const now = nowIso();
  await db.prepare(
    `INSERT INTO vendor_deduction_applications (id, deduction_id, month, amount, applied_by_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(cuid(), deductionId, month, amount, appliedById, now);
  const applied = round2(d.applied_amount + amount);
  const status = applied >= d.amount ? "APPLIED" : "PARTIALLY_APPLIED";
  await db.prepare("UPDATE vendor_deductions SET applied_amount = ?, status = ?, updated_at = ? WHERE id = ?").run(applied, status, now, deductionId);
  return (await getVendorDeduction(deductionId))!;
}

export interface VendorAccount {
  vendorId: string;
  vendorName: string | null;
  month: string;
  monthLabel: string;
  /** Σ non-VAT base rent of the vendor's rented equipment for the month. */
  grossRent: number;
  /** Outstanding deductions (amount − applied) dated on or before the
   *  month-end, not cancelled. */
  deductionsPending: number;
  /** Deductions applied against this month. */
  deductionsApplied: number;
  /** Advances dated on or before the month-end, not yet applied to an
   *  earlier month's payable (see VendorAdvance). */
  priorAdvances: number;
  /** Gross − applied − prior advances (floored at 0). */
  payable: number;
  paid: number;
  balance: number;
  equipment: { equipmentId: string; equipmentCode: string | null; registrationNo: string | null; baseAmount: number }[];
  pendingDeductions: VendorDeductionRow[];
  appliedThisMonth: { deductionId: string; reason: string | null; reference: string | null; amount: number }[];
  priorAdvancesDetail: { id: string; advanceDate: string; amount: number; reference: string | null }[];
  payments: { id: string; paymentDate: string; amount: number; paymentMethodLabel: string | null; reference: string | null }[];
}

/**
 * The vendor account for one month (spec §10.3). Gross rent is computed
 * live from attendance + rates (same computeTimesheet the timesheet page
 * uses), so the account always reflects current attendance; generating
 * the timesheet snapshots the same numbers.
 */
export async function vendorAccount(vendorId: string, month: string): Promise<VendorAccount> {
  const db = getDb();
  const vendor = await getVendor(vendorId);
  if (!vendor) throw new Error(`Vendor not found: ${vendorId}`);
  const { end } = monthRange(month);
  const rented = await db
    .prepare("SELECT id, equipment_code, registration_no FROM equipment WHERE vendor_id = ? AND ownership = 'RENTAL' AND is_active = 1 ORDER BY equipment_code")
    .all(vendorId) as { id: string; equipment_code: string | null; registration_no: string | null }[];
  const equipment: VendorAccount["equipment"] = [];
  let grossRent = 0;
  for (const e of rented) {
    const base = (await computeTimesheet(e.id, month)).baseAmount;
    grossRent = round2(grossRent + base);
    equipment.push({ equipmentId: e.id, equipmentCode: e.equipment_code, registrationNo: e.registration_no, baseAmount: base });
  }
  const deductions = await listVendorDeductions(vendorId);
  let deductionsPending = 0;
  const pendingDeductions: VendorDeductionRow[] = [];
  for (const d of deductions) {
    if (d.status !== "CANCELLED" && d.deduction_date <= end && d.remaining_amount > 0) {
      deductionsPending = round2(deductionsPending + d.remaining_amount);
      pendingDeductions.push(d);
    }
  }
  const appliedRows = await db
    .prepare(
      `SELECT a.deduction_id AS deductionId, d.reason AS reason, d.reference AS reference, a.amount AS amount
       FROM vendor_deduction_applications a LEFT JOIN vendor_deductions d ON d.id = a.deduction_id
       WHERE d.vendor_id = ? AND a.month = ? ORDER BY a.created_at`
    )
    .all(vendorId, month) as unknown as VendorAccount["appliedThisMonth"];
  let deductionsApplied = 0;
  for (const a of appliedRows) deductionsApplied = round2(deductionsApplied + a.amount);
  const priorRows = await db
    .prepare(
      `SELECT id, advance_date AS advanceDate, amount, reference FROM vendor_advances
       WHERE vendor_id = ? AND advance_date <= ? AND (applied_in_month IS NULL OR applied_in_month >= ?)
       ORDER BY advance_date`
    )
    .all(vendorId, end, month) as unknown as VendorAccount["priorAdvancesDetail"];
  let priorAdvances = 0;
  for (const a of priorRows) priorAdvances = round2(priorAdvances + a.amount);
  const payable = Math.max(0, round2(grossRent - deductionsApplied - priorAdvances));
  const payments = await db
    .prepare(
      `SELECT p.id AS id, p.payment_date AS paymentDate, p.amount AS amount, m.label AS paymentMethodLabel, p.reference AS reference
       FROM vendor_payments p LEFT JOIN master_list_values m ON m.id = p.payment_method_id
       WHERE p.vendor_id = ? AND p.month = ? ORDER BY p.payment_date, p.created_at`
    )
    .all(vendorId, month) as unknown as VendorAccount["payments"];
  let paid = 0;
  for (const p of payments) paid = round2(paid + p.amount);
  return {
    vendorId,
    vendorName: vendor.name,
    month,
    monthLabel: monthLabel(month),
    grossRent,
    deductionsPending,
    deductionsApplied,
    priorAdvances,
    payable,
    paid,
    balance: round2(payable - paid),
    equipment,
    pendingDeductions,
    appliedThisMonth: appliedRows,
    priorAdvancesDetail: priorRows,
    payments,
  };
}

/** Remaining balance of a month's payable (payable − paid). */
export async function vendorMonthRemaining(vendorId: string, month: string): Promise<number> {
  const a = await vendorAccount(vendorId, month);
  return round2(a.payable - a.paid);
}

// ---------------------------------------------------------------------------
// Exports — CSV formats (designed in this chunk; no existing format was
// supplied, spec §15).
// ---------------------------------------------------------------------------

export const EQUIPMENT_CSV_COLUMNS = [
  "Equipment Code",
  "Registration No.",
  "Type",
  "Ownership",
  "Capacity",
  "Make",
  "Model",
  "Vendor",
  "Project",
  "Operator",
  "Rate Basis",
  "Monthly Rate (SAR)",
  "Daily Rate (SAR)",
  "Internal Monthly Cost (SAR)",
  "External Rental",
] as const;

export function equipmentCsvRow(e: EquipmentRow): Record<string, unknown> {
  return {
    "Equipment Code": e.equipment_code,
    "Registration No.": e.registration_no,
    Type: e.type_label,
    Ownership: e.ownership === "RENTAL" ? "Rental" : "Company-Owned",
    Capacity: e.capacity,
    Make: e.make,
    Model: e.model,
    Vendor: e.vendor_name,
    Project: e.project_name ?? "Company level",
    Operator: e.operator_name,
    "Rate Basis": e.rate_basis === "MONTHLY" ? "Monthly" : "Daily",
    "Monthly Rate (SAR)": e.monthly_rate,
    "Daily Rate (SAR)": e.daily_rate,
    "Internal Monthly Cost (SAR)": e.internal_monthly_cost,
    "External Rental": e.external_rental === 1 ? "Yes" : "No",
  };
}

export const TIMESHEET_CSV_COLUMNS = [
  "Equipment Code",
  "Registration No.",
  "Month",
  "Ownership",
  "Used Days",
  "Idle Days",
  "Down Days",
  "Off-Hire Days",
  "Billable Days",
  "Utilisation %",
  "Effective Cost / Used Day (SAR)",
  "Base Non-VAT (SAR)",
  "VAT Rate %",
  "VAT (SAR)",
  "Total (SAR)",
  "Idle Expense (SAR)",
] as const;

export function timesheetCsvRow(t: TimesheetComputed): Record<string, unknown> {
  return {
    "Equipment Code": t.equipmentCode,
    "Registration No.": t.registrationNo,
    Month: monthLabel(t.month),
    Ownership: t.ownership === "RENTAL" ? "Rental" : "Company-Owned",
    "Used Days": t.usedDays,
    "Idle Days": t.idleDays,
    "Down Days": t.downDays,
    "Off-Hire Days": t.offHireDays,
    "Billable Days": t.billableDays,
    "Utilisation %": t.utilisation,
    "Effective Cost / Used Day (SAR)": t.effectiveCostPerUsedDay,
    "Base Non-VAT (SAR)": t.baseAmount,
    "VAT Rate %": t.vatRate,
    "VAT (SAR)": t.vatAmount,
    "Total (SAR)": t.totalAmount,
    "Idle Expense (SAR)": t.idleExpense,
  };
}

// ---------------------------------------------------------------------------
// Extra exports (spec §15) — equipment attendance register + vendor
// account. Formats designed in Chunk 8 (no existing format was supplied).
// ---------------------------------------------------------------------------

/** Equipment-attendance CSV: one row per attendance day, with the
 *  classified day type (Used / Idle / Breakdown / Off-Hire). */
export const EQUIPMENT_ATTENDANCE_CSV_COLUMNS = [
  "Date",
  "Equipment Code",
  "Registration No.",
  "Project",
  "Status",
  "Day Type",
  "Comment",
] as const;

export function equipmentAttendanceCsvRow(r: EquipmentAttendanceRow): Record<string, unknown> {
  return {
    Date: r.work_date,
    "Equipment Code": r.equipment_code,
    "Registration No.": r.registration_no ?? "",
    Project: r.project_name ?? "Company level",
    Status: r.status_label ?? "",
    "Day Type": r.status_class,
    Comment: r.comment ?? "",
  };
}

/** Vendor-account CSV: one row per vendor per month — the spec §10.3
 *  account (gross rent − deductions applied − prior advances = payable;
 *  balance = payable − paid). Equipment codes are listed so the row
 *  stays traceable to the rented assets. */
export const VENDOR_ACCOUNT_CSV_COLUMNS = [
  "Vendor",
  "Month",
  "Equipment",
  "Gross Rent (SAR)",
  "Deductions Applied (SAR)",
  "Deductions Pending (SAR)",
  "Prior Advances (SAR)",
  "Payable (SAR)",
  "Paid (SAR)",
  "Balance (SAR)",
] as const;

export function vendorAccountCsvRow(v: VendorRow, account: VendorAccount): Record<string, unknown> {
  return {
    Vendor: v.name,
    Month: monthLabel(account.month),
    Equipment: account.equipment.map((e) => e.equipmentCode ?? "?").join("; "),
    "Gross Rent (SAR)": account.grossRent,
    "Deductions Applied (SAR)": account.deductionsApplied,
    "Deductions Pending (SAR)": account.deductionsPending,
    "Prior Advances (SAR)": account.priorAdvances,
    "Payable (SAR)": account.payable,
    "Paid (SAR)": account.paid,
    "Balance (SAR)": account.balance,
  };
}
