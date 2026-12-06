// HR helpers (Chunk 1, spec §5.1–§5.3).
// - Employee codes are generated sequentially (EMP-0001, …): the spec
//   requires an Employee ID and the live form did not have one.
// - Expiry states reuse lib/expiry.ts (30-day window, confirmed 6 Dec 2026).
// - "Missing required documents" is computed from occupation_requirements:
//   a Working employee whose occupation requires a document type must have
//   an active document of that type; otherwise it is listed as missing and
//   surfaces on the Documents page (§5.2 dashboard alerts).
import { getDb, cuid, nowIso } from "./db";
import { expiryState, daysToExpiry, type ExpiryState } from "./expiry";

export const EMPLOYEE_STATUSES = ["WORKING", "VACATION", "REJOINING", "EXIT"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

/** Next free employee code, e.g. EMP-0003. */
export async function nextEmployeeCode(): Promise<string> {
  const row = await getDb()
    .prepare("SELECT employee_code FROM employees ORDER BY employee_code DESC LIMIT 1")
    .get() as { employee_code: string } | undefined;
  const n = row ? parseInt(row.employee_code.replace("EMP-", ""), 10) + 1 : 1;
  return `EMP-${String(Number.isFinite(n) ? n : 1).padStart(4, "0")}`;
}

export interface EmployeeRow {
  id: string;
  employee_code: string;
  full_name: string;
  arabic_name: string | null;
  father_name: string | null;
  date_of_birth: string | null;
  nationality: string | null;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  occupation_id: string;
  occupation_label: string | null;
  status: string;
  joining_date: string | null;
  iqama_number: string | null;
  passport_number: string | null;
  border_number: string | null;
  visa_number: string | null;
  insurance_number: string | null;
  bank_name: string | null;
  account_number: string | null;
  iban: string | null;
  saudi_contact: string | null;
  home_contact: string | null;
  email: string | null;
  photo_file_id: string | null;
  created_at: string;
  updated_at: string;
}

export const EMPLOYEE_SELECT = `
  e.*, c.name AS company_name, p.name AS project_name, o.label AS occupation_label
  FROM employees e
  LEFT JOIN companies c ON c.id = e.company_id
  LEFT JOIN projects p ON p.id = e.project_id
  LEFT JOIN master_list_values o ON o.id = e.occupation_id
`;

export async function getEmployee(id: string): Promise<EmployeeRow | undefined> {
  return await getDb().prepare(`SELECT ${EMPLOYEE_SELECT} WHERE e.id = ?`).get(id) as unknown as EmployeeRow | undefined;
}

export interface DocumentRow {
  id: string;
  employee_id: string;
  employee_name: string | null;
  employee_code: string | null;
  document_type_id: string;
  document_type_label: string | null;
  document_number: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  file_id: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
  state: ExpiryState;
  days_to_expiry: number | null;
}

export const DOCUMENT_SELECT = `
  d.*, e.full_name AS employee_name, e.employee_code AS employee_code,
  t.label AS document_type_label
  FROM employee_documents d
  LEFT JOIN employees e ON e.id = d.employee_id
  LEFT JOIN master_list_values t ON t.id = d.document_type_id
`;

export function withExpiry(d: Omit<DocumentRow, "state" | "days_to_expiry">): DocumentRow {
  if (!d.expiry_date) return { ...d, state: "Normal", days_to_expiry: null };
  return { ...d, state: expiryState(d.expiry_date), days_to_expiry: daysToExpiry(d.expiry_date) };
}

export async function getDocument(id: string): Promise<DocumentRow | undefined> {
  const row = await getDb().prepare(`SELECT ${DOCUMENT_SELECT} WHERE d.id = ?`).get(id) as
    | Omit<DocumentRow, "state" | "days_to_expiry">
    | undefined;
  return row ? withExpiry(row) : undefined;
}

/** Active documents for one employee, newest first, with expiry state. */
export async function getEmployeeDocuments(employeeId: string): Promise<DocumentRow[]> {
  const rows = await getDb()
    .prepare(`SELECT ${DOCUMENT_SELECT} WHERE d.employee_id = ? AND d.is_active = 1 ORDER BY d.expiry_date`)
    .all(employeeId) as unknown as Omit<DocumentRow, "state" | "days_to_expiry">[];
  return rows.map(withExpiry);
}

/** Required document types for an occupation that the employee does NOT
 *  currently hold as an active document. Only Working employees are
 *  checked — Exit / Vacation staff do not raise missing-document alerts. */
export async function missingRequiredDocuments(employee: EmployeeRow): Promise<{ document_type_id: string; label: string }[]> {
  if (employee.status !== "WORKING") return [];
  const required = await getDb()
    .prepare(
      `SELECT r.document_type_id, t.label FROM occupation_requirements r
       JOIN master_list_values t ON t.id = r.document_type_id
       WHERE r.occupation_id = ? AND r.required = 1`
    )
    .all(employee.occupation_id) as { document_type_id: string; label: string }[];
  const held = new Set(
    ((await getDb()
      .prepare("SELECT document_type_id FROM employee_documents WHERE employee_id = ? AND is_active = 1")
      .all(employee.id)) as { document_type_id: string }[]).map((r) => r.document_type_id)
  );
  return required.filter((r) => !held.has(r.document_type_id));
}

export async function writeEmployeeHistory(input: {
  employeeId: string;
  eventType: "CREATED" | "STATUS_CHANGE" | "TRANSFER" | "DOCUMENT_REPLACED" | "EDIT" | "SALARY_CHANGE";
  summary: string;
  oldValue?: unknown;
  newValue?: unknown;
  actorId?: string | null;
}) {
  await getDb()
    .prepare(
      `INSERT INTO employee_history (id, employee_id, event_type, summary, old_value, new_value, actor_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      cuid(),
      input.employeeId,
      input.eventType,
      input.summary,
      input.oldValue === undefined ? null : JSON.stringify(input.oldValue),
      input.newValue === undefined ? null : JSON.stringify(input.newValue),
      input.actorId ?? null,
      nowIso()
    );
}

// ---------------------------------------------------------------------------
// Exports (spec §15) — document register + employee history. Formats
// designed in Chunk 8 (no existing format was supplied).
// ---------------------------------------------------------------------------

/** Employee-document CSV: one row per document, with the 30-day expiry
 *  state and days to expiry (negative = overdue). */
export const DOCUMENT_CSV_COLUMNS = [
  "Employee ID",
  "Employee Name",
  "Document Type",
  "Document Number",
  "Issue Date",
  "Expiry Date",
  "State",
  "Days To Expiry",
  "Active",
] as const;

export function documentCsvRow(d: DocumentRow): Record<string, unknown> {
  return {
    "Employee ID": d.employee_code,
    "Employee Name": d.employee_name,
    "Document Type": d.document_type_label,
    "Document Number": d.document_number ?? "",
    "Issue Date": d.issue_date ?? "",
    "Expiry Date": d.expiry_date ?? "",
    State: d.state,
    "Days To Expiry": d.days_to_expiry ?? "",
    Active: d.is_active === 1 ? "Yes" : "No",
  };
}

/** Employee-history CSV: one row per history event (transfers, status
 *  changes, document replacements, edits, salary changes). */
export const HISTORY_CSV_COLUMNS = [
  "Employee ID",
  "Employee Name",
  "Date",
  "Event",
  "Summary",
  "Old Value",
  "New Value",
] as const;

export interface HistoryCsvInput {
  employee_code: string | null;
  employee_name: string | null;
  event_type: string;
  summary: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}

export function historyCsvRow(h: HistoryCsvInput): Record<string, unknown> {
  return {
    "Employee ID": h.employee_code,
    "Employee Name": h.employee_name,
    Date: h.created_at,
    Event: h.event_type,
    Summary: h.summary,
    "Old Value": h.old_value ?? "",
    "New Value": h.new_value ?? "",
  };
}
