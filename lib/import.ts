// Historical import engine (Chunk 9, spec §20).
// One shared module used by every import API route and the import page,
// so parsing, column mapping, normalising, duplicate detection,
// date/currency/VAT validation and the migration reference live in
// exactly one place — no route re-implements them.
//
// Workflow: upload (CSV/XLSX, max 5 MB, max 2,000 rows) → choose entity
// group + sheet → column mapping (suggested from headers) → VALIDATE
// (dry run: per-row errors, duplicates, unmapped values — nothing
// written) → preview → CONFIRM (writes only the valid rows, each with
// its migration reference in import_rows, audited per run with the real
// actor name) → reconciliation report.
//
// Migration reference: "<file name>#<sheet>:row <n>" — e.g.
// "employees-2024.csv#Sheet1:row 3". It is stored on every import_rows
// row (record_type + record_id point at the imported record) and in the
// run audit entry, so every imported row stays traceable to its exact
// spreadsheet row without adding a column to every business table.
//
// Upload size note: files are capped at 5 MB / 2,000 rows. CSV is parsed
// row by row from the uploaded text; XLSX is parsed with ExcelJS, which
// needs the workbook buffer (the library has no streaming reader), so
// XLSX parsing is bounded by the size cap rather than truly streaming.
// That limit is recorded here, not hidden.
import { getDb, cuid, nowIso } from "./db";
import { isValidDate, isValidMonth, round2, monthRange } from "./payroll";
import { validMasterValue, insertExpense, validateExpenseInput, checkPettyCashRoom, allocationBalance, vatAmounts } from "./finance";
import { nextEmployeeCode, writeEmployeeHistory } from "./hr";
import { setSalaryProfile } from "./payroll";
import { insertReceipt, validateReceiptInput, insertIssue, validateIssueInput, checkEarlyIssue, insertReturn, validateReturnInput, insertAdjustment, validateAdjustmentInput, stockBalance, holdingFor, getItem, getStore } from "./inventory";
import { insertStructure, resolveComponents, validateStructureInput, insertProgressEntry, validateProgressInput, insertClaim, validateClaimInput, listStructureComponents } from "./structures";
import { insertCompanyDocument } from "./company-documents";
import { vendorAccount, nextEquipmentCode } from "./equipment";
import { writeAudit } from "./audit";
import type { SessionUser } from "./db";

export const IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024;
export const IMPORT_MAX_ROWS = 2000;

export function migrationRef(fileName: string, sheet: string | null, rowNo: number): string {
  return `${fileName}#${sheet || "Sheet1"}:row ${rowNo}`;
}

// ---------------------------------------------------------------------------
// Spreadsheet parsing (CSV + XLSX)
// ---------------------------------------------------------------------------

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

/** Minimal CSV parser: quoted fields, embedded commas/quotes, CRLF. */
export function parseCsv(text: string): ParsedSheet {
  const rows: string[][] = [];
  let cur: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ",") { cur.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      cur.push(field); field = "";
      rows.push(cur); cur = [];
    } else field += ch;
  }
  if (field !== "" || cur.length > 0) { cur.push(field); rows.push(cur); }
  const nonEmpty = rows.filter((r) => r.some((c) => String(c).trim() !== ""));
  if (nonEmpty.length === 0) return { headers: [], rows: [] };
  const headers = nonEmpty[0].map((h) => String(h).trim());
  const out: Record<string, string>[] = [];
  for (const r of nonEmpty.slice(1)) {
    const obj: Record<string, string> = {};
    headers.forEach((h, i) => { obj[h] = String(r[i] ?? "").trim(); });
    out.push(obj);
  }
  return { headers, rows: out };
}

function excelCellValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (o.text !== undefined) return String(o.text);
    if (o.result !== undefined) return excelCellValue(o.result);
    return "";
  }
  return String(v).trim();
}

/** Parse an uploaded file. Returns one ParsedSheet per sheet. */
export async function parseSpreadsheet(
  buf: Buffer, fileName: string
): Promise<{ sheets: string[]; data: Record<string, ParsedSheet> }> {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".csv")) {
    const parsed = parseCsv(buf.toString("utf8"));
    return { sheets: ["Sheet1"], data: { Sheet1: parsed } };
  }
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    // ExcelJS is lazy-imported (see lib/exports.ts): it must stay a
    // server external, never webpack-bundled.
    const ExcelJS = await import("exceljs");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    const data: Record<string, ParsedSheet> = {};
    const sheets: string[] = [];
    wb.eachSheet((ws) => {
      sheets.push(ws.name);
      let headers: string[] = [];
      const rows: Record<string, string>[] = [];
      ws.eachRow((row, rowNo) => {
        const vals: string[] = [];
        row.eachCell((cell) => { vals[Number(cell.col) - 1] = excelCellValue(cell.value); });
        if (rowNo === 1) headers = vals.map((v) => String(v || "").trim());
        else if (vals.some((v) => String(v || "").trim() !== "")) {
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => { obj[h] = String(vals[i] ?? "").trim(); });
          rows.push(obj);
        }
      });
      data[ws.name] = { headers, rows };
    });
    return { sheets, data };
  }
  throw new Error("File must be CSV (.csv) or Excel (.xlsx)");
}

// ---------------------------------------------------------------------------
// Normalising: headers, numbers, dates, labels
// ---------------------------------------------------------------------------

export function normHeader(h: string): string {
  return String(h || "")
    .trim()
    .toLowerCase()
    .replace(/\(sar\)|\(t\)|\(days\)|\(%\)/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function parseNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = String(raw).trim().replace(/sar/i, "").replace(/,/g, "").replace(/\s+/g, "");
  if (s === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const MONTH_NAMES: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12",
};

/** Accept YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, "06 Dec 2026", Excel
 *  serial dates (numbers 30000–60000) and Date objects. Returns
 *  YYYY-MM-DD, or null when the value is not a recognisable date. */
export function parseDate(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString().slice(0, 10);
  if (typeof raw === "number" && raw > 30000 && raw < 60000) {
    const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
    return d.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return isValidDate(s) ? s : null;
  let m = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    return isValidDate(iso) ? iso : null;
  }
  m = s.match(/^(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{4})$/);
  if (m) {
    const mo = MONTH_NAMES[m[2].slice(0, 3).toLowerCase()];
    if (mo) {
      const iso = `${m[3]}-${mo}-${m[1].padStart(2, "0")}`;
      return isValidDate(iso) ? iso : null;
    }
  }
  return null;
}

/** Accept YYYY-MM, "Dec 2026", or a full date (month taken from it). */
export function parseMonth(raw: unknown): string | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const s = String(raw).trim();
  if (isValidMonth(s)) return s;
  const d = parseDate(s);
  if (d) return d.slice(0, 7);
  const m = s.match(/^([A-Za-z]{3,9})\s+(\d{4})$/);
  if (m) {
    const mo = MONTH_NAMES[m[1].slice(0, 3).toLowerCase()];
    if (mo) return `${m[2]}-${mo}`;
  }
  return null;
}

export function parseBool(raw: unknown): boolean | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const s = String(raw).trim().toLowerCase();
  if (["yes", "y", "true", "1", "approved", "x"].includes(s)) return true;
  if (["no", "n", "false", "0", ""].includes(s)) return false;
  return null;
}

// ---------------------------------------------------------------------------
// Lookups (case-insensitive label matching = "normalising spellings")
// ---------------------------------------------------------------------------

export async function masterByLabel(type: string, label: string): Promise<{ id: string; label: string } | undefined> {
  const db = getDb();
  const rows = await db
    .prepare("SELECT id, label FROM master_list_values WHERE type = ? AND is_active = 1")
    .all(type) as { id: string; label: string }[];
  const want = label.trim().toLowerCase();
  return rows.find((r) => r.label.trim().toLowerCase() === want)
    || rows.find((r) => r.label.trim().toLowerCase().replace(/[^a-z0-9]/g, "") === want.replace(/[^a-z0-9]/g, ""));
}

export async function companyByName(name: string): Promise<{ id: string; name: string } | undefined> {
  const db = getDb();
  const rows = await db.prepare("SELECT id, name FROM companies").all() as { id: string; name: string }[];
  const want = name.trim().toLowerCase();
  return rows.find((r) => r.name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === name.trim());
}

export async function defaultCompanyId(): Promise<string> {
  const row = await getDb().prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined
    || (await getDb().prepare("SELECT id FROM companies ORDER BY name LIMIT 1").get() as { id: string } | undefined);
  if (!row) throw new Error("No company exists yet — import companies first");
  return row.id;
}

export async function projectByCodeOrName(codeOrName: string, companyId: string): Promise<{ id: string; code: string; name: string } | undefined> {
  const db = getDb();
  const want = codeOrName.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, code, name FROM projects WHERE company_id = ?").all(companyId) as { id: string; code: string; name: string }[];
  return rows.find((r) => r.code.trim().toLowerCase() === want)
    || rows.find((r) => r.name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === codeOrName.trim());
}

export async function employeeByCodeOrName(codeOrName: string): Promise<{ id: string; employee_code: string; full_name: string } | undefined> {
  const db = getDb();
  const want = codeOrName.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, employee_code, full_name FROM employees").all() as { id: string; employee_code: string; full_name: string }[];
  return rows.find((r) => r.employee_code.trim().toLowerCase() === want)
    || rows.find((r) => r.full_name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === codeOrName.trim());
}

export async function vendorByName(name: string, companyId: string): Promise<{ id: string; name: string } | undefined> {
  const db = getDb();
  const want = name.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, name FROM vendors WHERE company_id = ?").all(companyId) as { id: string; name: string }[];
  return rows.find((r) => r.name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === name.trim());
}

export async function equipmentByCodeOrReg(codeOrReg: string): Promise<{ id: string; equipment_code: string; registration_no: string | null; vendor_id: string | null; company_id: string } | undefined> {
  const db = getDb();
  const want = codeOrReg.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, equipment_code, registration_no, vendor_id, company_id FROM equipment").all() as { id: string; equipment_code: string; registration_no: string | null; vendor_id: string | null; company_id: string }[];
  return rows.find((r) => r.equipment_code.trim().toLowerCase() === want)
    || rows.find((r) => (r.registration_no || "").trim().toLowerCase() === want)
    || rows.find((r) => r.id === codeOrReg.trim());
}

export async function itemByName(name: string, companyId: string): Promise<{ id: string; name: string } | undefined> {
  const db = getDb();
  const want = name.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, name FROM inventory_items WHERE company_id = ?").all(companyId) as { id: string; name: string }[];
  return rows.find((r) => r.name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === name.trim());
}

export async function storeByName(name: string, companyId: string): Promise<{ id: string; name: string; company_id: string; project_id: string | null } | undefined> {
  const db = getDb();
  const want = name.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, name, company_id, project_id FROM inventory_stores WHERE company_id = ?").all(companyId) as { id: string; name: string; company_id: string; project_id: string | null }[];
  return rows.find((r) => r.name.trim().toLowerCase() === want)
    || rows.find((r) => r.id === name.trim());
}

export async function structureByRef(ref: string, companyId: string): Promise<{ id: string; reference: string } | undefined> {
  const db = getDb();
  const want = ref.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, reference FROM structures WHERE company_id = ?").all(companyId) as { id: string; reference: string }[];
  return rows.find((r) => r.reference.trim().toLowerCase() === want)
    || rows.find((r) => r.id === ref.trim());
}

export async function allocationByRef(ref: string, companyId: string): Promise<{ id: string; reference: string | null } | undefined> {
  const db = getDb();
  const rows = await db.prepare("SELECT id, reference FROM petty_cash_allocations WHERE company_id = ?").all(companyId) as { id: string; reference: string | null }[];
  const want = ref.trim().toLowerCase();
  return rows.find((r) => (r.reference || "").trim().toLowerCase() === want)
    || rows.find((r) => r.id === ref.trim());
}

export async function variantByLabel(itemId: string, label: string): Promise<{ id: string; label: string } | undefined> {
  const db = getDb();
  const want = label.trim().toLowerCase();
  const rows = await db.prepare("SELECT id, label FROM item_variants WHERE item_id = ?").all(itemId) as { id: string; label: string }[];
  return rows.find((r) => r.label.trim().toLowerCase() === want)
    || rows.find((r) => r.id === label.trim());
}

// ---------------------------------------------------------------------------
// Entity groups — field definitions (the column-mapping reference)
// ---------------------------------------------------------------------------

export type FieldType =
  | "string" | "number" | "money" | "date" | "month" | "bool"
  | "label" | "option" | "company" | "project" | "employee" | "vendor"
  | "equipment" | "item" | "store" | "structure" | "allocation";

export interface FieldDef {
  key: string;
  header: string;
  aliases?: string[];
  required?: boolean;
  type: FieldType;
  masterType?: string;
  masterTypes?: string[];
  options?: { label: string; value: string }[];
  example: string;
  defaultCompany?: boolean;
}

export type Resolved = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export interface ImportCtx {
  actor: SessionUser;
  fileName: string;
  sheet: string | null;
}

export interface GroupDef {
  id: string;
  label: string;
  description: string;
  supported: boolean;
  stubReason?: string;
  recordType: string;
  naturalKeyLabel: string;
  order: number;
  fields: FieldDef[];
  amountField?: string;
  dateField?: string;
  example: Record<string, string>;
  validate?: (v: Resolved) => Promise<string | null> | string | null;
  insert: (v: Resolved, ctx: ImportCtx) => Promise<{ recordId: string; summary: string }> | { recordId: string; summary: string };
  duplicateKey: (v: Resolved) => string | null;
  duplicateCheck?: ((v: Resolved) => Promise<string | null> | string | null) | null;
}

const F = (key: string, header: string, type: FieldType, extra: Partial<FieldDef> = {}): FieldDef =>
  ({ key, header, type, example: "", ...extra });
const STR = (key: string, header: string, extra: Partial<FieldDef> = {}) => F(key, header, "string", extra);
const NUM = (key: string, header: string, extra: Partial<FieldDef> = {}) => F(key, header, "number", extra);
const MONEY = (key: string, header: string, extra: Partial<FieldDef> = {}) => F(key, header, "money", extra);
const DATE = (key: string, header: string, extra: Partial<FieldDef> = {}) => F(key, header, "date", extra);
const COMPANY = (extra: Partial<FieldDef> = {}) =>
  F("company", "Company", "company", { example: "TAICON", defaultCompany: true, ...extra });
const OPT = (key: string, header: string, options: { label: string; value: string }[], extra: Partial<FieldDef> = {}) =>
  F(key, header, "option", { options, example: options[0]?.label ?? "", ...extra });
const LBL = (key: string, header: string, masterType: string, extra: Partial<FieldDef> = {}) =>
  F(key, header, "label", { masterType, example: "", ...extra });

const STATUS_OPTS = [
  { label: "Working", value: "WORKING" }, { label: "Vacation", value: "VACATION" },
  { label: "Rejoining", value: "REJOINING" }, { label: "Exit", value: "EXIT" },
];
const TAX_OPTS = [
  { label: "VAT", value: "VAT" }, { label: "Non-VAT", value: "NON_VAT" },
];
const ATT_OPTS = [
  { label: "Present", value: "PRESENT" }, { label: "Absent", value: "ABSENT" },
];
const PROG_OPTS = [
  { label: "Not Started", value: "NOT_STARTED" },
  { label: "Partially Complete", value: "PARTIALLY_COMPLETE" },
  { label: "Complete", value: "COMPLETE" },
];

async function dbRow(sql: string, ...params: (string | number | null)[]): Promise<Record<string, unknown> | undefined> {
  return await getDb().prepare(sql).get(...params) as Record<string, unknown> | undefined;
}
async function dbExists(sql: string, ...params: (string | number | null)[]): Promise<boolean> {
  return !!await dbRow(sql, ...params);
}

/** VAT/total cross-check shared by expenses and receipts.
 *  When the file gives a Total (or a VAT amount) it must agree with
 *  base × rate, within 0.01 SAR — otherwise the row is an error, never
 *  silently "fixed". */
export function vatCheck(base: unknown, rate: unknown, vatAmount: unknown, total: unknown): string | null {
  const b = typeof base === "number" ? base : null;
  if (b === null) return null;
  const r = typeof rate === "number" ? rate : 15;
  const expectedVat = round2((b * r) / 100);
  if (typeof vatAmount === "number" && Math.abs(vatAmount - expectedVat) > 0.01) {
    return `VAT amount SAR ${vatAmount} does not match base SAR ${b} × ${r}% = SAR ${expectedVat}`;
  }
  if (typeof total === "number") {
    const expectedTotal = round2(b + expectedVat);
    if (Math.abs(total - expectedTotal) > 0.01) {
      return `Total SAR ${total} does not match base SAR ${b} + VAT SAR ${expectedVat} = SAR ${expectedTotal}`;
    }
  }
  return null;
}

export const IMPORT_GROUPS: GroupDef[] = [
  {
    id: "companies", label: "Companies", description: "Company master records (spec §4). One row per legal company.",
    supported: true, recordType: "Company", naturalKeyLabel: "Company name", order: 1,
    fields: [
      STR("name", "Company Name", { required: true, example: "TAICON" }),
      STR("legalName", "Legal Name", { example: "TAICON" }),
      OPT("status", "Status", [
        { label: "Active", value: "ACTIVE" }, { label: "On hold", value: "ON_HOLD" },
        { label: "Completed", value: "COMPLETED" }, { label: "Inactive", value: "INACTIVE" },
      ]),
      STR("bankInfo", "Bank Info"), STR("taxInfo", "Tax Info"), STR("registrationInfo", "Registration Info"),
    ],
    example: { "Company Name": "BTIC", "Legal Name": "BTIC", "Status": "Active" },
    duplicateKey: (v) => `company:${String(v.name || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM companies WHERE LOWER(name) = LOWER(?)", String(v.name)) ? `A company named "${v.name}" already exists` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO companies (id, name, legal_name, status, bank_info, tax_info, registration_info, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, v.name, v.legalName || null, v.status || "ACTIVE", v.bankInfo || null, v.taxInfo || null, v.registrationInfo || null, now, now);
      return { recordId: id, summary: `Created company ${v.name}` };
    },
  },
  {
    id: "projects", label: "Projects", description: "Project master records (spec §4). Company first, then projects.",
    supported: true, recordType: "Project", naturalKeyLabel: "Project code", order: 2,
    fields: [
      COMPANY(),
      STR("name", "Project Name", { required: true, example: "Hail Tower" }),
      STR("code", "Project Code", { required: true, example: "HAIL-01" }),
      STR("location", "Location"), DATE("startDate", "Start Date"),
      STR("scope", "Scope"), STR("mainContractor", "Main Contractor"), STR("contractNo", "Contract No"),
      OPT("status", "Status", [
        { label: "Active", value: "ACTIVE" }, { label: "On hold", value: "ON_HOLD" },
        { label: "Completed", value: "COMPLETED" }, { label: "Inactive", value: "INACTIVE" },
      ]),
    ],
    example: { Company: "TAICON", "Project Name": "Hail Tower", "Project Code": "HAIL-01", Location: "Hail" },
    duplicateKey: (v) => `project:${String(v.code || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM projects WHERE LOWER(code) = LOWER(?)", String(v.code)) ? `A project with code "${v.code}" already exists` : null,
    insert: async (v) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO projects (id, company_id, name, code, location, start_date, scope, main_contractor, contract_no, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, v.company, v.name, v.code, v.location || null, v.startDate || null, v.scope || null, v.mainContractor || null, v.contractNo || null, v.status || "ACTIVE", now, now);
      return { recordId: id, summary: `Created project ${v.name} (${v.code})` };
    },
  },
  {
    id: "master-data", label: "Master data", description: "Configurable list values (spec §16) — one row per value.",
    supported: true, recordType: "MasterListValue", naturalKeyLabel: "List type + label", order: 3,
    fields: [
      OPT("type", "List Type", [
        { label: "Occupations", value: "OCCUPATION" }, { label: "Equipment types", value: "EQUIPMENT_TYPE" },
        { label: "Equipment statuses", value: "EQUIPMENT_STATUS" }, { label: "Expense categories", value: "EXPENSE_CATEGORY" },
        { label: "Duty types", value: "DUTY_TYPE" }, { label: "Document types", value: "DOCUMENT_TYPE" },
        { label: "Inventory categories", value: "INVENTORY_CATEGORY" }, { label: "Structure types", value: "STRUCTURE_TYPE" },
        { label: "Work components", value: "WORK_COMPONENT" }, { label: "Units", value: "UNIT" },
        { label: "Payment methods", value: "PAYMENT_METHOD" }, { label: "Deduction types", value: "DEDUCTION_TYPE" },
        { label: "G&A categories", value: "GA_CATEGORY" },
      ], { required: true }),
      STR("label", "Label", { required: true, example: "Welder" }),
      STR("code", "Code"), NUM("weight", "Weight (t)"), STR("description", "Description"),
    ],
    example: { "List Type": "Occupations", Label: "Welder" },
    duplicateKey: (v) => `master:${v.type}:${String(v.label || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM master_list_values WHERE type = ? AND LOWER(label) = LOWER(?)", String(v.type), String(v.label)) ? `Master data already has "${v.label}" in ${v.type}` : null,
    insert: async (v) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO master_list_values (id, type, label, code, is_active, sort_order, weight, description, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?)")
        .run(id, v.type, v.label, v.code || null, typeof v.weight === "number" ? v.weight : null, v.description || null, now, now);
      return { recordId: id, summary: `Added master-data value "${v.label}" (${v.type})` };
    },
  },
  {
    id: "employees", label: "Employees", description: "Employee master records (spec §5.1). Employee ID is auto-generated when left blank.",
    supported: true, recordType: "Employee", naturalKeyLabel: "Employee ID", order: 4,
    fields: [
      STR("employeeCode", "Employee ID", { example: "EMP-0003" }),
      STR("fullName", "Full Name", { required: true, example: "Muhammad Ahmed" }),
      STR("arabicName", "Arabic Name"), STR("fatherName", "Father Name"),
      DATE("dateOfBirth", "Date of Birth"), STR("nationality", "Nationality", { example: "Pakistani" }),
      COMPANY(),
      F("project", "Project", "project"),
      LBL("occupation", "Occupation", "OCCUPATION", { required: true, example: "Lineman" }),
      OPT("status", "Status", STATUS_OPTS),
      DATE("joiningDate", "Joining Date"),
      STR("iqamaNumber", "Iqama Number"), STR("passportNumber", "Passport Number"),
      STR("borderNumber", "Border Number"), STR("visaNumber", "Visa Number"), STR("insuranceNumber", "Insurance Number"),
      STR("bankName", "Bank Name"), STR("accountNumber", "Account Number"), STR("iban", "IBAN"),
      STR("saudiContact", "Saudi Contact"), STR("homeContact", "Home Contact"), STR("email", "Email"),
    ],
    example: { "Full Name": "Test Worker", Occupation: "Lineman", Nationality: "Pakistani", "Joining Date": "2025-01-15" },
    duplicateKey: (v) => `employee:${String(v.employeeCode || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => {
      if (await dbExists("SELECT id FROM employees WHERE LOWER(employee_code) = LOWER(?)", String(v.employeeCode))) return `Employee ID "${v.employeeCode}" already exists`;
      if (v.iqamaNumber && await dbExists("SELECT id FROM employees WHERE iqama_number = ?", String(v.iqamaNumber))) return `Iqama number "${v.iqamaNumber}" already belongs to another employee`;
      return null;
    },
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO employees (id, employee_code, full_name, arabic_name, father_name, date_of_birth, nationality, company_id, project_id, occupation_id, status, joining_date, iqama_number, passport_number, border_number, visa_number, insurance_number, bank_name, account_number, iban, saudi_contact, home_contact, email, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.employeeCode, v.fullName, v.arabicName || null, v.fatherName || null, v.dateOfBirth || null, v.nationality || null, v.company, v.project || null, v.occupation, v.status || "WORKING", v.joiningDate || null, v.iqamaNumber || null, v.passportNumber || null, v.borderNumber || null, v.visaNumber || null, v.insuranceNumber || null, v.bankName || null, v.accountNumber || null, v.iban || null, v.saudiContact || null, v.homeContact || null, v.email || null, now, now);
      await writeEmployeeHistory({ employeeId: id, eventType: "CREATED", summary: `Employee ${v.employeeCode} created by historical import`, newValue: { fullName: v.fullName }, actorId: ctx.actor.id });
      return { recordId: id, summary: `Created employee ${v.employeeCode} "${v.fullName}"` };
    },
  },
  {
    id: "employee-documents", label: "Employee documents", description: "Employee documents (spec §5.2/§5.3). Same-type replacement rule applies: a new document deactivates the old one of that type.",
    supported: true, recordType: "EmployeeDocument", naturalKeyLabel: "Employee + document type + number", order: 5,
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      LBL("documentType", "Document Type", "DOCUMENT_TYPE", { required: true, example: "Iqama" }),
      STR("documentNumber", "Document Number"), DATE("issueDate", "Issue Date"), DATE("expiryDate", "Expiry Date"),
    ],
    example: { "Employee ID": "EMP-0001", "Document Type": "Iqama", "Document Number": "2345678901", "Expiry Date": "2027-01-20" },
    validate: (v) => v.issueDate && v.expiryDate && String(v.issueDate) > String(v.expiryDate) ? "Issue date must not be after expiry date" : null,
    duplicateKey: (v) => `empdoc:${v.employee}:${v.documentType}:${String(v.documentNumber || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.documentNumber && await dbExists("SELECT id FROM employee_documents WHERE employee_id = ? AND document_type_id = ? AND document_number = ? AND is_active = 1", String(v.employee), String(v.documentType), String(v.documentNumber)) ? `An active document of this type with number "${v.documentNumber}" already exists for this employee` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("UPDATE employee_documents SET is_active = 0, updated_at = ? WHERE employee_id = ? AND document_type_id = ? AND is_active = 1").run(now, v.employee, v.documentType);
      await db.prepare("INSERT INTO employee_documents (id, employee_id, document_type_id, document_number, issue_date, expiry_date, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
        .run(id, v.employee, v.documentType, v.documentNumber || null, v.issueDate || null, v.expiryDate || null, now, now);
      return { recordId: id, summary: `Added document for employee ${v.employee}` };
    },
  },
  {
    id: "salary-profiles", label: "Salary profiles (payroll values)", description: "Base salary per employee (spec §6.2) — the payroll input, not a payroll run.",
    supported: true, recordType: "SalaryProfile", naturalKeyLabel: "Employee ID", order: 6, amountField: "baseSalary",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      MONEY("baseSalary", "Base Salary (SAR)", { required: true, example: "3000" }),
      DATE("effectiveFrom", "Effective From"),
    ],
    example: { "Employee ID": "EMP-0001", "Base Salary (SAR)": "3000", "Effective From": "2025-01-15" },
    duplicateKey: (v) => `salary:${v.employee}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const row = await setSalaryProfile(String(v.employee), Number(v.baseSalary), v.effectiveFrom ? String(v.effectiveFrom) : null, ctx.actor.id);
      await writeEmployeeHistory({ employeeId: String(v.employee), eventType: "SALARY_CHANGE", summary: `Base salary set to SAR ${v.baseSalary} by historical import`, newValue: { baseSalary: v.baseSalary }, actorId: ctx.actor.id });
      return { recordId: row.id, summary: `Set base salary SAR ${v.baseSalary} for employee ${v.employee}` };
    },
  },
  {
    id: "attendance", label: "Employee attendance", description: "Daily attendance (spec §6.1). Money amounts are Finance-entered; the import accepts them only as historical values.",
    supported: true, recordType: "EmployeeAttendance", naturalKeyLabel: "Employee + date + project", order: 7, dateField: "workDate",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      DATE("workDate", "Date", { required: true, example: "2026-11-02" }),
      F("project", "Project", "project"),
      OPT("status", "Status", ATT_OPTS, { required: true }),
      NUM("overtimeHours", "Overtime Hours"), F("fridayDuty", "Friday Duty", "bool"), F("watchmanDuty", "Watchman Duty", "bool"),
      F("watchmanDouble", "Watchman Double Duty", "bool"),
      MONEY("overtimeAmount", "Overtime (SAR)"), MONEY("fridayAmount", "Friday Duty (SAR)"), MONEY("watchmanAmount", "Watchman Duty (SAR)"),
      STR("comment", "Comment"),
    ],
    example: { "Employee ID": "EMP-0001", Date: "2026-11-02", Status: "Present", "Overtime Hours": "2" },
    duplicateKey: (v) => `att:${v.employee}:${v.workDate}:${String(v.project || "")}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM employee_attendance WHERE employee_id = ? AND work_date = ? AND COALESCE(project_id, '') = COALESCE(?, '')", String(v.employee), String(v.workDate), v.project ? String(v.project) : null) ? `Attendance already exists for this employee on ${v.workDate}` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO employee_attendance (id, employee_id, project_id, work_date, status, overtime_hours, friday_duty, watchman_duty, watchman_double, overtime_amount, friday_amount, watchman_amount, comment, entered_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.employee, v.project || null, v.workDate, v.status, typeof v.overtimeHours === "number" ? v.overtimeHours : 0, v.fridayDuty ? 1 : 0, v.watchmanDuty ? 1 : 0, v.watchmanDouble ? 1 : 0, typeof v.overtimeAmount === "number" ? v.overtimeAmount : null, typeof v.fridayAmount === "number" ? v.fridayAmount : null, typeof v.watchmanAmount === "number" ? v.watchmanAmount : null, v.comment || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Attendance ${v.status} for ${v.employee} on ${v.workDate}` };
    },
  },
  {
    id: "employee-advances", label: "Worker advances", description: "Advances paid to workers (spec §7.4). A petty-cash link is blocked when it would exceed the allocation's remaining balance.",
    supported: true, recordType: "EmployeeAdvance", naturalKeyLabel: "Employee + date + amount + reference", order: 8, amountField: "amount", dateField: "advanceDate",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      DATE("advanceDate", "Advance Date", { required: true, example: "2026-11-05" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "500" }),
      STR("reason", "Reason"), STR("reference", "Reference"),
      F("allocation", "Petty Cash Allocation Reference", "allocation"),
    ],
    example: { "Employee ID": "EMP-0001", "Advance Date": "2026-11-05", "Amount (SAR)": "500", Reference: "ADV-PC-001" },
    validate: async (v) => {
      if (v.allocation) {
        const bal = await allocationBalance(String(v.allocation));
        if (round2(Number(v.amount)) > bal.remaining) return `Advance SAR ${v.amount} exceeds the remaining petty-cash balance of SAR ${bal.remaining}`;
      }
      return null;
    },
    duplicateKey: (v) => `adv:${v.employee}:${v.advanceDate}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.reference && await dbExists("SELECT id FROM employee_advances WHERE employee_id = ? AND reference = ?", String(v.employee), String(v.reference)) ? `An advance with reference "${v.reference}" already exists for this employee` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO employee_advances (id, employee_id, advance_date, amount, reason, reference, recovered_amount, status, recovered_in_run_id, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, 'OPEN', NULL, ?, ?, ?)`)
        .run(id, v.employee, v.advanceDate, round2(Number(v.amount)), v.reason || null, v.reference || null, ctx.actor.id, now, now);
      if (v.allocation) await db.prepare("INSERT INTO petty_cash_advance_links (id, allocation_id, advance_id, created_at) VALUES (?, ?, ?, ?)").run(cuid(), v.allocation, id, now);
      return { recordId: id, summary: `Advance SAR ${v.amount} for ${v.employee} on ${v.advanceDate}` };
    },
  },
  {
    id: "employee-deductions", label: "Worker deductions", description: "Other payroll deductions (spec §6.2).",
    supported: true, recordType: "EmployeeDeduction", naturalKeyLabel: "Employee + date + amount + type", order: 9, amountField: "amount", dateField: "deductionDate",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      LBL("deductionType", "Deduction Type", "DEDUCTION_TYPE", { example: "Early Uniform / PPE Issue" }),
      DATE("deductionDate", "Deduction Date", { required: true, example: "2026-11-10" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "150" }),
      STR("reason", "Reason"), STR("reference", "Reference"),
    ],
    example: { "Employee ID": "EMP-0001", "Deduction Date": "2026-11-10", "Amount (SAR)": "150", Reason: "Early uniform issue" },
    duplicateKey: (v) => `ded:${v.employee}:${v.deductionDate}:${v.amount}:${String(v.deductionType || "")}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO employee_deductions (id, employee_id, deduction_type_id, deduction_date, amount, reason, reference, applied_in_run_id, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
        .run(id, v.employee, v.deductionType || null, v.deductionDate, round2(Number(v.amount)), v.reason || null, v.reference || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Deduction SAR ${v.amount} for ${v.employee} on ${v.deductionDate}` };
    },
  },
  {
    id: "petty-cash", label: "Petty cash allocations", description: "Petty-cash allocations to a foreman/project (spec §7.1). Import allocations before the expenses and advances drawn on them.",
    supported: true, recordType: "PettyCashAllocation", naturalKeyLabel: "Foreman + date + amount + reference", order: 10, amountField: "amount", dateField: "allocationDate",
    fields: [
      COMPANY(), F("project", "Project", "project"),
      STR("foremanName", "Foreman", { required: true, example: "Ahmed Khan" }),
      DATE("allocationDate", "Allocation Date", { required: true, example: "2026-11-01" }),
      MONEY("amount", "Allocated (SAR)", { required: true, example: "5000" }),
      STR("reference", "Reference"), STR("notes", "Notes"),
    ],
    example: { Company: "TAICON", Foreman: "Ahmed Khan", "Allocation Date": "2026-11-01", "Allocated (SAR)": "5000", Reference: "PC-NOV-01" },
    duplicateKey: (v) => `pc:${v.company}:${String(v.foremanName || "").trim().toLowerCase()}:${v.allocationDate}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.reference && await dbExists("SELECT id FROM petty_cash_allocations WHERE company_id = ? AND reference = ?", String(v.company), String(v.reference)) ? `A petty-cash allocation with reference "${v.reference}" already exists` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO petty_cash_allocations (id, company_id, project_id, foreman_name, allocation_date, amount, reference, notes, attachment_file_id, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`)
        .run(id, v.company, v.project || null, v.foremanName, v.allocationDate, round2(Number(v.amount)), v.reference || null, v.notes || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Allocated petty cash SAR ${v.amount} to ${v.foremanName}` };
    },
  },
];

const EXPENSE_FIELDS: FieldDef[] = [
  COMPANY(), F("project", "Project", "project"),
  LBL("category", "Category", "EXPENSE_CATEGORY", { required: true, example: "Diesel" }),
  DATE("expenseDate", "Expense Date", { required: true, example: "2026-11-03" }),
  OPT("taxType", "Tax Type", TAX_OPTS, { required: true }),
  MONEY("baseAmount", "Base Amount (SAR)", { required: true, example: "1000" }),
  NUM("vatRate", "VAT Rate %", { example: "15" }),
  MONEY("vatAmount", "VAT Amount (SAR)"), MONEY("totalAmount", "Total Amount (SAR)"),
  LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD", { required: true, example: "Petty Cash" }),
  F("allocation", "Petty Cash Allocation Reference", "allocation"),
  STR("party", "Party"), STR("invoiceNo", "Invoice No"), STR("notes", "Notes"),
];
function expenseValidate(isGAndA: boolean) {
  return async (v: Resolved): Promise<string | null> => {
    const vatErr = v.taxType === "VAT" ? vatCheck(v.baseAmount, v.vatRate, v.vatAmount, v.totalAmount) : null;
    if (vatErr) return vatErr;
    if (v.taxType === "NON_VAT" && typeof v.totalAmount === "number" && Math.abs(v.totalAmount - Number(v.baseAmount)) > 0.01) {
      return `Total SAR ${v.totalAmount} does not match non-VAT base SAR ${v.baseAmount}`;
    }
    const input = {
      companyId: String(v.company), projectId: v.project ? String(v.project) : null,
      categoryId: isGAndA ? null : v.category ? String(v.category) : null,
      gaCategoryId: isGAndA ? (v.category ? String(v.category) : null) : null,
      isGAndA, expenseDate: String(v.expenseDate), taxType: v.taxType as "VAT" | "NON_VAT",
      baseAmount: Number(v.baseAmount), vatRate: typeof v.vatRate === "number" ? v.vatRate : null,
      paymentMethodId: String(v.paymentMethod), pettyCashAllocationId: v.allocation ? String(v.allocation) : null,
      party: v.party ? String(v.party) : null, invoiceNo: v.invoiceNo ? String(v.invoiceNo) : null,
      notes: v.notes ? String(v.notes) : null, receiptFileId: null,
    };
    const err = await validateExpenseInput(input);
    if (err) return err;
    if (input.pettyCashAllocationId) {
      const vat = vatAmounts(input.taxType, input.baseAmount, input.vatRate);
      const room = await checkPettyCashRoom(input.pettyCashAllocationId, vat.totalAmount);
      if (room) return room;
    }
    return null;
  };
}
function expenseInsert(isGAndA: boolean) {
  return async (v: Resolved, ctx: ImportCtx): Promise<{ recordId: string; summary: string }> => {
    const row = await insertExpense({
      companyId: String(v.company), projectId: v.project ? String(v.project) : null,
      categoryId: isGAndA ? null : v.category ? String(v.category) : null,
      gaCategoryId: isGAndA ? (v.category ? String(v.category) : null) : null,
      isGAndA, expenseDate: String(v.expenseDate), taxType: v.taxType as "VAT" | "NON_VAT",
      baseAmount: Number(v.baseAmount), vatRate: typeof v.vatRate === "number" ? v.vatRate : null,
      paymentMethodId: String(v.paymentMethod), pettyCashAllocationId: v.allocation ? String(v.allocation) : null,
      party: v.party ? String(v.party) : null, invoiceNo: v.invoiceNo ? String(v.invoiceNo) : null,
      notes: v.notes ? String(v.notes) : null, receiptFileId: null,
    }, ctx.actor.id);
    return { recordId: row.id, summary: `${isGAndA ? "G&A" : "Project"} expense SAR ${row.total_amount} on ${v.expenseDate}` };
  };
}

IMPORT_GROUPS.push(
  {
    id: "expenses", label: "Expenses (project)", description: "Project expenses, VAT or non-VAT (spec §7.2). Uses the Chunk 8 expense CSV columns. Petty-cash expenses are blocked when they exceed the allocation's remaining balance.",
    supported: true, recordType: "Expense", naturalKeyLabel: "Date + category + total + invoice", order: 11, amountField: "totalAmount", dateField: "expenseDate",
    fields: EXPENSE_FIELDS,
    example: { Company: "TAICON", Category: "Diesel", "Expense Date": "2026-11-03", "Tax Type": "VAT", "Base Amount (SAR)": "1000", "VAT Rate %": "15", "Total Amount (SAR)": "1150", "Payment Method": "Petty Cash", "Petty Cash Allocation Reference": "PC-NOV-01" },
    validate: expenseValidate(false),
    duplicateKey: (v) => `exp:${v.company}:${v.expenseDate}:${v.category}:${v.totalAmount ?? v.baseAmount}:${String(v.invoiceNo || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => {
      const total = typeof v.totalAmount === "number" ? v.totalAmount : round2(Number(v.baseAmount) * (v.taxType === "VAT" ? 1 + (typeof v.vatRate === "number" ? v.vatRate : 15) / 100 : 1));
      return await dbExists("SELECT id FROM expenses WHERE company_id = ? AND expense_date = ? AND category_id = ? AND total_amount = ? AND COALESCE(invoice_no, '') = COALESCE(?, '') AND is_g_and_a = 0",
        String(v.company), String(v.expenseDate), String(v.category), total, v.invoiceNo ? String(v.invoiceNo) : null)
        ? "An identical project expense already exists for this date, category and total" : null;
    },
    insert: expenseInsert(false),
  },
  {
    id: "company-g-and-a", label: "Company G&A", description: "Company G&A expenses (spec §7.5) — company level, never a project. Same VAT rules as project expenses.",
    supported: true, recordType: "Expense", naturalKeyLabel: "Date + G&A category + total + invoice", order: 12, amountField: "totalAmount", dateField: "expenseDate",
    fields: [
      COMPANY(),
      F("category", "G&A Category", "label", { required: true, masterType: "GA_CATEGORY", example: "Camp Rent" }),
      DATE("expenseDate", "Expense Date", { required: true, example: "2026-11-03" }),
      OPT("taxType", "Tax Type", TAX_OPTS, { required: true }),
      MONEY("baseAmount", "Base Amount (SAR)", { required: true, example: "2000" }),
      NUM("vatRate", "VAT Rate %"), MONEY("vatAmount", "VAT Amount (SAR)"), MONEY("totalAmount", "Total Amount (SAR)"),
      LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD", { required: true, example: "Bank Transfer" }),
      STR("party", "Party"), STR("invoiceNo", "Invoice No"), STR("notes", "Notes"),
    ],
    example: { Company: "TAICON", "G&A Category": "Camp Rent", "Expense Date": "2026-11-03", "Tax Type": "Non-VAT", "Base Amount (SAR)": "2000", "Payment Method": "Bank Transfer" },
    validate: expenseValidate(true),
    duplicateKey: (v) => `ganda:${v.company}:${v.expenseDate}:${v.category}:${v.totalAmount ?? v.baseAmount}:${String(v.invoiceNo || "").trim().toLowerCase()}`,
    duplicateCheck: null,
    insert: expenseInsert(true),
  },
  {
    id: "vendors", label: "Vendors", description: "Vendor master records (spec §10.3) — contact details only; financials are separate groups.",
    supported: true, recordType: "Vendor", naturalKeyLabel: "Vendor name (per company)", order: 13,
    fields: [
      COMPANY(),
      STR("name", "Vendor Name", { required: true, example: "Hail Heavy Equipment Rental" }),
      STR("contactPerson", "Contact Person"), STR("phone", "Phone"), STR("email", "Email"),
      STR("address", "Address"), STR("notes", "Notes"),
    ],
    example: { Company: "TAICON", "Vendor Name": "Hail Heavy Equipment Rental", "Contact Person": "Khalid" },
    duplicateKey: (v) => `vendor:${v.company}:${String(v.name || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM vendors WHERE company_id = ? AND LOWER(name) = LOWER(?)", String(v.company), String(v.name)) ? `Vendor "${v.name}" already exists for this company` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO vendors (id, company_id, name, contact_person, phone, email, address, notes, is_active, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
        .run(id, v.company, v.name, v.contactPerson || null, v.phone || null, v.email || null, v.address || null, v.notes || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Registered vendor ${v.name}` };
    },
  },
  {
    id: "equipment", label: "Equipment", description: "Equipment register (spec §9.1). Equipment Code is auto-generated when left blank; rented equipment needs a vendor, owned equipment needs an internal monthly cost.",
    supported: true, recordType: "Equipment", naturalKeyLabel: "Registration no. (or equipment code)", order: 14,
    fields: [
      STR("equipmentCode", "Equipment Code", { example: "EQ-0003" }),
      COMPANY(), F("project", "Project", "project"),
      F("vendor", "Vendor", "vendor"),
      OPT("ownership", "Ownership", [
        { label: "Rental", value: "RENTAL" }, { label: "Company-owned", value: "COMPANY_OWNED" },
      ], { required: true }),
      LBL("type", "Equipment Type", "EQUIPMENT_TYPE", { required: true, example: "Crane" }),
      STR("registrationNo", "Registration No.", { example: "ABC-1234" }),
      STR("capacity", "Capacity"), STR("make", "Make"), STR("model", "Model"),
      STR("operatorName", "Operator Name"), STR("operatorContact", "Operator Contact"),
      STR("operatorIqama", "Operator Iqama"), STR("operatorLicenceNo", "Operator Licence No"),
      DATE("operatorLicenceExpiry", "Operator Licence Expiry"),
      OPT("rateBasis", "Rate Basis", [
        { label: "Monthly", value: "MONTHLY" }, { label: "Daily", value: "DAILY" },
      ]),
      MONEY("monthlyRate", "Monthly Rate (SAR)"), MONEY("dailyRate", "Daily Rate (SAR)"),
      MONEY("internalMonthlyCost", "Internal Monthly Cost (SAR)"), NUM("vatRate", "VAT Rate %"),
      DATE("allocatedFrom", "Allocated From"),
    ],
    example: { Ownership: "Rental", "Equipment Type": "Crane", "Registration No.": "ABC-1234", "Rate Basis": "Monthly", "Monthly Rate (SAR)": "57000", "Vendor": "Hail Heavy Equipment Rental" },
    validate: (v) => {
      if (v.ownership === "RENTAL") {
        if (!v.vendor) return "A rental equipment needs a vendor (owner)";
        if (v.rateBasis === "MONTHLY" && !(typeof v.monthlyRate === "number" && v.monthlyRate > 0)) return "A monthly-rented equipment needs a monthly rate more than 0";
        if (v.rateBasis === "DAILY" && !(typeof v.dailyRate === "number" && v.dailyRate > 0)) return "A daily-rented equipment needs a daily rate more than 0";
      } else if (v.ownership === "COMPANY_OWNED") {
        if (v.vendor) return "Company-owned equipment has no vendor — the owner is the company";
        if (!(typeof v.internalMonthlyCost === "number" && v.internalMonthlyCost > 0)) return "Company-owned equipment needs an internal monthly cost more than 0 (spec §11)";
      }
      if (typeof v.vatRate === "number" && v.vatRate < 0) return "VAT rate must be 0 or more";
      return null;
    },
    duplicateKey: (v) => `eq:${String(v.registrationNo || v.equipmentCode || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => {
      if (v.registrationNo && await dbExists("SELECT id FROM equipment WHERE registration_no = ?", String(v.registrationNo))) return `Registration no. "${v.registrationNo}" already exists`;
      if (v.equipmentCode && await dbExists("SELECT id FROM equipment WHERE equipment_code = ?", String(v.equipmentCode))) return `Equipment code "${v.equipmentCode}" already exists`;
      return null;
    },
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO equipment (id, equipment_code, company_id, project_id, vendor_id, ownership, type_id, registration_no, capacity, make, model, operator_name, operator_contact, operator_iqama, operator_licence_no, operator_licence_expiry, rate_basis, monthly_rate, daily_rate, internal_monthly_cost, vat_rate, external_rental, is_active, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`)
        .run(id, v.equipmentCode, v.company, v.project || null, v.vendor || null, v.ownership, v.type, v.registrationNo || null, v.capacity || null, v.make || null, v.model || null, v.operatorName || null, v.operatorContact || null, v.operatorIqama || null, v.operatorLicenceNo || null, v.operatorLicenceExpiry || null, v.rateBasis || "MONTHLY", typeof v.monthlyRate === "number" ? v.monthlyRate : null, typeof v.dailyRate === "number" ? v.dailyRate : null, typeof v.internalMonthlyCost === "number" ? v.internalMonthlyCost : null, typeof v.vatRate === "number" ? v.vatRate : (v.ownership === "RENTAL" ? 15 : null), ctx.actor.id, now, now);
      await db.prepare("INSERT INTO equipment_allocations (id, equipment_id, project_id, allocated_from, allocated_to, notes, created_by_id, created_at) VALUES (?, ?, ?, ?, NULL, 'Registered', ?, ?)")
        .run(cuid(), id, v.project || null, v.allocatedFrom || now.slice(0, 10), ctx.actor.id, now);
      return { recordId: id, summary: `Registered ${v.ownership === "RENTAL" ? "rented" : "company-owned"} equipment ${v.equipmentCode}` };
    },
  },
  {
    id: "equipment-attendance", label: "Equipment attendance", description: "Daily equipment attendance (spec §9.2). Status is an Equipment Status master value.",
    supported: true, recordType: "EquipmentAttendance", naturalKeyLabel: "Equipment + date + project", order: 15, dateField: "workDate",
    fields: [
      F("equipment", "Equipment Code", "equipment", { required: true, example: "EQ-0001" }),
      F("project", "Project", "project"),
      DATE("workDate", "Date", { required: true, example: "2026-11-02" }),
      LBL("status", "Status", "EQUIPMENT_STATUS", { required: true, example: "Working" }),
      STR("comment", "Comment"),
    ],
    example: { "Equipment Code": "EQ-0001", Date: "2026-11-02", Status: "Working" },
    duplicateKey: (v) => `eqatt:${v.equipment}:${v.workDate}:${String(v.project || "")}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM equipment_attendance WHERE equipment_id = ? AND work_date = ? AND COALESCE(project_id, '') = COALESCE(?, '')", String(v.equipment), String(v.workDate), v.project ? String(v.project) : null) ? `Equipment attendance already exists for this equipment on ${v.workDate}` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO equipment_attendance (id, equipment_id, project_id, work_date, status_id, comment, entered_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, v.equipment, v.project || null, v.workDate, v.status, v.comment || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Equipment attendance for ${v.equipment} on ${v.workDate}` };
    },
  },
  {
    id: "vendor-deductions", label: "Vendor deductions (repairs)", description: "Repair/vendor deductions (spec §10.3). Recorded at RECORDED; applying them to a rent month stays in the Vendors register.",
    supported: true, recordType: "VendorDeduction", naturalKeyLabel: "Vendor + date + amount + reference", order: 16, amountField: "amount", dateField: "deductionDate",
    fields: [
      COMPANY(), F("vendor", "Vendor", "vendor", { required: true, example: "Hail Heavy Equipment Rental" }),
      F("equipment", "Equipment Code", "equipment"),
      DATE("deductionDate", "Deduction Date", { required: true, example: "2026-11-04" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "4000" }),
      STR("reason", "Reason"), STR("reference", "Reference"),
      OPT("status", "Status", [
        { label: "Recorded", value: "RECORDED" }, { label: "Pending", value: "PENDING" },
        { label: "Partially Applied", value: "PARTIALLY_APPLIED" }, { label: "Applied", value: "APPLIED" },
        { label: "Cancelled", value: "CANCELLED" },
      ]),
    ],
    example: { Vendor: "Hail Heavy Equipment Rental", "Deduction Date": "2026-11-04", "Amount (SAR)": "4000", Reason: "Tyre repair", Reference: "DED-001" },
    duplicateKey: (v) => `vded:${v.vendor}:${v.deductionDate}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.reference && await dbExists("SELECT id FROM vendor_deductions WHERE vendor_id = ? AND reference = ?", String(v.vendor), String(v.reference)) ? `A vendor deduction with reference "${v.reference}" already exists` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO vendor_deductions (id, vendor_id, equipment_id, deduction_date, amount, applied_amount, reason, reference, status, cancel_reason, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, NULL, ?, ?, ?)`)
        .run(id, v.vendor, v.equipment || null, v.deductionDate, round2(Number(v.amount)), v.reason || null, v.reference || null, v.status || "RECORDED", ctx.actor.id, now, now);
      return { recordId: id, summary: `Vendor deduction SAR ${v.amount} for ${v.vendor}` };
    },
  },
  {
    id: "vendor-advances", label: "Vendor advances", description: "Advances paid to vendors (spec §10.3, \"prior advances\" offsetting later rent).",
    supported: true, recordType: "VendorAdvance", naturalKeyLabel: "Vendor + date + amount + reference", order: 17, amountField: "amount", dateField: "advanceDate",
    fields: [
      COMPANY(), F("vendor", "Vendor", "vendor", { required: true, example: "Hail Heavy Equipment Rental" }),
      DATE("advanceDate", "Advance Date", { required: true, example: "2026-11-01" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "2000" }),
      STR("reason", "Reason"), STR("reference", "Reference"),
      F("appliedInMonth", "Applied In Month", "month"),
    ],
    example: { Vendor: "Hail Heavy Equipment Rental", "Advance Date": "2026-11-01", "Amount (SAR)": "2000", Reference: "VADV-001" },
    duplicateKey: (v) => `vadv:${v.vendor}:${v.advanceDate}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.reference && await dbExists("SELECT id FROM vendor_advances WHERE vendor_id = ? AND reference = ?", String(v.vendor), String(v.reference)) ? `A vendor advance with reference "${v.reference}" already exists` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO vendor_advances (id, vendor_id, advance_date, amount, reason, reference, applied_in_month, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.vendor, v.advanceDate, round2(Number(v.amount)), v.reason || null, v.reference || null, v.appliedInMonth || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Vendor advance SAR ${v.amount} to ${v.vendor}` };
    },
  },
  {
    id: "vendor-payments", label: "Vendor payments", description: "Rent payments to vendors (spec §10.3). NOT hard-blocked on the computed remaining balance: historical rent accrual depends on attendance that may be imported in a later file, so an over-payment is flagged in the reconciliation report instead of rejected.",
    supported: true, recordType: "VendorPayment", naturalKeyLabel: "Vendor + month + date + amount", order: 18, amountField: "amount", dateField: "paymentDate",
    fields: [
      COMPANY(), F("vendor", "Vendor", "vendor", { required: true, example: "Hail Heavy Equipment Rental" }),
      F("month", "Month", "month", { required: true, example: "2026-11" }),
      DATE("paymentDate", "Payment Date", { required: true, example: "2026-11-30" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "51000" }),
      LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD", { required: true, example: "Bank Transfer" }),
      STR("reference", "Reference"), STR("notes", "Notes"),
    ],
    example: { Vendor: "Hail Heavy Equipment Rental", Month: "2026-11", "Payment Date": "2026-11-30", "Amount (SAR)": "51000", "Payment Method": "Bank Transfer" },
    duplicateKey: (v) => `vpay:${v.vendor}:${v.month}:${v.paymentDate}:${v.amount}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO vendor_payments (id, vendor_id, month, payment_date, amount, payment_method_id, reference, notes, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.vendor, v.month, v.paymentDate, round2(Number(v.amount)), v.paymentMethod, v.reference || null, v.notes || null, ctx.actor.id, now, now);
      const { end } = monthRange(String(v.month));
      await db.prepare("UPDATE vendor_advances SET applied_in_month = ?, updated_at = ? WHERE vendor_id = ? AND advance_date <= ? AND (applied_in_month IS NULL OR applied_in_month = ?)")
        .run(v.month, now, v.vendor, end, v.month);
      return { recordId: id, summary: `Vendor payment SAR ${v.amount} to ${v.vendor} for ${v.month}` };
    },
  },
);

IMPORT_GROUPS.push(
  {
    id: "inventory-items", label: "Inventory items", description: "Inventory item masters (spec §12). Variants are a semicolon-separated list and are created with the item.",
    supported: true, recordType: "InventoryItem", naturalKeyLabel: "Item name (per company)", order: 19,
    fields: [
      COMPANY(),
      STR("name", "Item", { required: true, example: "Work Uniform" }),
      LBL("category", "Category", "INVENTORY_CATEGORY", { required: true, example: "PPE" }),
      LBL("unit", "Unit", "UNIT", { required: true, example: "Piece" }),
      STR("description", "Description"), NUM("minStock", "Minimum Stock"), NUM("reissueIntervalDays", "Re-issue Interval (Days)"),
      STR("variants", "Variants", { example: "S; M; L" }),
    ],
    example: { Company: "TAICON", Item: "Work Uniform", Category: "PPE", Unit: "Piece", "Minimum Stock": "10", "Re-issue Interval (Days)": "180", Variants: "S; M; L" },
    duplicateKey: (v) => `item:${v.company}:${String(v.name || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM inventory_items WHERE company_id = ? AND LOWER(name) = LOWER(?)", String(v.company), String(v.name)) ? `Inventory item "${v.name}" already exists for this company` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO inventory_items (id, company_id, name, category_id, unit_id, description, min_stock, reissue_interval_days, is_active, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
        .run(id, v.company, v.name, v.category, v.unit, v.description || null, typeof v.minStock === "number" ? v.minStock : 0, typeof v.reissueIntervalDays === "number" ? v.reissueIntervalDays : null, ctx.actor.id, now, now);
      const variants = String(v.variants || "").split(";").map((s) => s.trim()).filter(Boolean);
      for (const label of [...new Set(variants)]) {
        await db.prepare("INSERT OR IGNORE INTO item_variants (id, item_id, label, is_active, created_by_id, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)")
          .run(cuid(), id, label, ctx.actor.id, now, now);
      }
      return { recordId: id, summary: `Added inventory item ${v.name}` };
    },
  },
  {
    id: "inventory-stores", label: "Inventory stores", description: "Stores (spec §12) — company level or project-scoped.",
    supported: true, recordType: "InventoryStore", naturalKeyLabel: "Store name (per company)", order: 20,
    fields: [
      COMPANY(), F("project", "Project", "project"),
      STR("name", "Store Name", { required: true, example: "Hail Store" }),
      STR("location", "Location"),
    ],
    example: { Company: "TAICON", "Store Name": "Hail Store", Location: "Hail site" },
    duplicateKey: (v) => `store:${v.company}:${String(v.name || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM inventory_stores WHERE company_id = ? AND LOWER(name) = LOWER(?)", String(v.company), String(v.name)) ? `Store "${v.name}" already exists for this company` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO inventory_stores (id, company_id, project_id, name, location, is_active, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)")
        .run(id, v.company, v.project || null, v.name, v.location || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Added store ${v.name}` };
    },
  },
  {
    id: "inventory-receipts", label: "Inventory receipts", description: "Stock receipts (spec §12). Reuses insertReceipt, so the linked expense is created at the same time — the purchase is an expense immediately and the stock increases at once, never counted twice.",
    supported: true, recordType: "InventoryReceipt", naturalKeyLabel: "Store + item + date + quantity + reference", order: 21, amountField: "totalCost", dateField: "receiptDate",
    fields: [
      COMPANY(),
      F("store", "Store", "store", { required: true, example: "Hail Store" }),
      F("item", "Item", "item", { required: true, example: "Work Uniform" }),
      STR("variant", "Variant"),
      DATE("receiptDate", "Receipt Date", { required: true, example: "2026-11-02" }),
      NUM("quantity", "Quantity", { required: true, example: "20" }),
      MONEY("unitCost", "Unit Cost (SAR)", { required: true, example: "250" }),
      OPT("taxType", "Tax Type", TAX_OPTS, { required: true }),
      NUM("vatRate", "VAT Rate %"),
      LBL("expenseCategory", "Expense Category", "EXPENSE_CATEGORY", { required: true, example: "Safety" }),
      LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD", { required: true, example: "Bank Transfer" }),
      STR("reference", "Reference"), STR("remarks", "Remarks"),
    ],
    example: { Store: "Hail Store", Item: "Work Uniform", Variant: "L", "Receipt Date": "2026-11-02", Quantity: "20", "Unit Cost (SAR)": "250", "Tax Type": "VAT", "VAT Rate %": "15", "Expense Category": "Safety", "Payment Method": "Bank Transfer" },
    validate: async (v) => {
      const total = round2(Number(v.quantity) * Number(v.unitCost));
      const vatErr = v.taxType === "VAT" ? vatCheck(total, v.vatRate, undefined, undefined) : null;
      if (vatErr) return vatErr;
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      if (v.variant && !variant) return `Variant "${v.variant}" does not exist for item "${v.item}" — import the item with its variants first`;
      const err = await validateReceiptInput({
        storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        receiptDate: String(v.receiptDate), quantity: Number(v.quantity), unitCost: Number(v.unitCost),
        taxType: v.taxType as "VAT" | "NON_VAT", vatRate: typeof v.vatRate === "number" ? v.vatRate : null,
        expenseCategoryId: String(v.expenseCategory), paymentMethodId: String(v.paymentMethod),
        reference: v.reference ? String(v.reference) : null, remarks: v.remarks ? String(v.remarks) : null,
      });
      return err;
    },
    duplicateKey: (v) => `receipt:${v.store}:${v.item}:${v.receiptDate}:${v.quantity}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      const { receipt, expense } = await insertReceipt({
        storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        receiptDate: String(v.receiptDate), quantity: Number(v.quantity), unitCost: Number(v.unitCost),
        taxType: v.taxType as "VAT" | "NON_VAT", vatRate: typeof v.vatRate === "number" ? v.vatRate : null,
        expenseCategoryId: String(v.expenseCategory), paymentMethodId: String(v.paymentMethod),
        reference: v.reference ? String(v.reference) : null, remarks: v.remarks ? String(v.remarks) : null,
      }, ctx.actor.id);
      return { recordId: receipt.id, summary: `Receipt ${v.quantity} × ${v.item} into ${v.store} (expense ${expense.id}, SAR ${receipt.total_cost})` };
    },
  },
  {
    id: "inventory-issues", label: "Inventory issues", description: "Issues to employees (spec §12). Blocked when stock does not cover the quantity; an early issue needs Approved = Yes.",
    supported: true, recordType: "InventoryIssue", naturalKeyLabel: "Employee + item + date + quantity", order: 22, dateField: "issueDate",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      COMPANY(),
      F("store", "Store", "store", { required: true, example: "Hail Store" }),
      F("item", "Item", "item", { required: true, example: "Work Uniform" }),
      STR("variant", "Variant"),
      DATE("issueDate", "Issue Date", { required: true, example: "2026-11-05" }),
      NUM("quantity", "Quantity", { required: true, example: "1" }),
      STR("remarks", "Remarks"),
      F("approved", "Approved", "bool"), STR("approvalNote", "Approval Note"),
      MONEY("deductionAmount", "Deduction Amount (SAR)"),
      LBL("deductionType", "Deduction Type", "DEDUCTION_TYPE"),
    ],
    example: { "Employee ID": "EMP-0001", Store: "Hail Store", Item: "Work Uniform", Variant: "L", "Issue Date": "2026-11-05", Quantity: "1" },
    validate: async (v) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      if (v.variant && !variant) return `Variant "${v.variant}" does not exist for this item`;
      const err = await validateIssueInput({
        employeeId: String(v.employee), storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        issueDate: String(v.issueDate), quantity: Number(v.quantity), remarks: v.remarks ? String(v.remarks) : null,
        approved: !!v.approved, approvalNote: v.approvalNote ? String(v.approvalNote) : null,
        deductionAmount: typeof v.deductionAmount === "number" ? v.deductionAmount : null,
        deductionTypeId: v.deductionType ? String(v.deductionType) : null,
      });
      if (err) return err;
      const bal = await stockBalance(String(v.store), String(v.item), variant?.id ?? null);
      if (Number(v.quantity) > bal.balance) return `Not enough stock: ${bal.balance} on hand in ${v.store}, issue asks for ${v.quantity}`;
      const early = await checkEarlyIssue(String(v.employee), String(v.item), String(v.issueDate));
      if (early.early && !v.approved) return `Early issue: last issued ${early.lastIssueDate}, next due ${early.earliestNextDate} — set Approved = Yes to import it`;
      return null;
    },
    duplicateKey: (v) => `issue:${v.employee}:${v.item}:${v.issueDate}:${v.quantity}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      const early = await checkEarlyIssue(String(v.employee), String(v.item), String(v.issueDate));
      const row = await insertIssue({
        employeeId: String(v.employee), storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        issueDate: String(v.issueDate), quantity: Number(v.quantity), remarks: v.remarks ? String(v.remarks) : null,
        approved: !!v.approved, approvalNote: v.approvalNote ? String(v.approvalNote) : null,
        deductionAmount: typeof v.deductionAmount === "number" ? v.deductionAmount : null,
        deductionTypeId: v.deductionType ? String(v.deductionType) : null,
      }, early, ctx.actor.id);
      return { recordId: row.id, summary: `Issue ${v.quantity} × ${v.item} to ${v.employee}` };
    },
  },
  {
    id: "inventory-returns", label: "Inventory returns", description: "Returns from employees (spec §12). Good returns restock; Damaged returns do not. Blocked when the employee does not hold that many.",
    supported: true, recordType: "InventoryReturn", naturalKeyLabel: "Employee + item + date + quantity + condition", order: 23, dateField: "returnDate",
    fields: [
      F("employee", "Employee ID", "employee", { required: true, example: "EMP-0001" }),
      COMPANY(),
      F("store", "Store", "store", { required: true, example: "Hail Store" }),
      F("item", "Item", "item", { required: true, example: "Work Uniform" }),
      STR("variant", "Variant"),
      DATE("returnDate", "Return Date", { required: true, example: "2026-11-20" }),
      NUM("quantity", "Quantity", { required: true, example: "1" }),
      OPT("condition", "Condition", [
        { label: "Good", value: "GOOD" }, { label: "Damaged", value: "DAMAGED" },
      ], { required: true }),
      STR("remarks", "Remarks"),
    ],
    example: { "Employee ID": "EMP-0001", Store: "Hail Store", Item: "Work Uniform", Variant: "L", "Return Date": "2026-11-20", Quantity: "1", Condition: "Good" },
    validate: async (v) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      if (v.variant && !variant) return `Variant "${v.variant}" does not exist for this item`;
      const err = await validateReturnInput({
        employeeId: String(v.employee), storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        returnDate: String(v.returnDate), quantity: Number(v.quantity), condition: v.condition as "GOOD" | "DAMAGED",
        remarks: v.remarks ? String(v.remarks) : null,
      });
      if (err) return err;
      const held = await holdingFor(String(v.employee), String(v.item), variant?.id ?? null);
      if (Number(v.quantity) > held) return `Employee holds ${held} of this item, return asks for ${v.quantity}`;
      return null;
    },
    duplicateKey: (v) => `return:${v.employee}:${v.item}:${v.returnDate}:${v.quantity}:${v.condition}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      const row = await insertReturn({
        employeeId: String(v.employee), storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        returnDate: String(v.returnDate), quantity: Number(v.quantity), condition: v.condition as "GOOD" | "DAMAGED",
        remarks: v.remarks ? String(v.remarks) : null,
      }, ctx.actor.id);
      return { recordId: row.id, summary: `Return ${v.quantity} × ${v.item} (${v.condition}) from ${v.employee}` };
    },
  },
  {
    id: "inventory-adjustments", label: "Inventory adjustments", description: "Stock adjustments (spec §12). Positive adds stock, negative removes it; a reason is required.",
    supported: true, recordType: "InventoryAdjustment", naturalKeyLabel: "Store + item + date + quantity + reason", order: 24, dateField: "adjustmentDate",
    fields: [
      COMPANY(),
      F("store", "Store", "store", { required: true, example: "Hail Store" }),
      F("item", "Item", "item", { required: true, example: "Work Uniform" }),
      STR("variant", "Variant"),
      DATE("adjustmentDate", "Adjustment Date", { required: true, example: "2026-11-15" }),
      NUM("quantity", "Quantity", { required: true, example: "-1" }),
      STR("reason", "Reason", { required: true, example: "Damaged in store" }),
    ],
    example: { Store: "Hail Store", Item: "Work Uniform", "Adjustment Date": "2026-11-15", Quantity: "-1", Reason: "Damaged in store" },
    validate: async (v) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      if (v.variant && !variant) return `Variant "${v.variant}" does not exist for this item`;
      return await validateAdjustmentInput({
        storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        adjustmentDate: String(v.adjustmentDate), quantity: Number(v.quantity), reason: String(v.reason),
      });
    },
    duplicateKey: (v) => `adj:${v.store}:${v.item}:${v.adjustmentDate}:${v.quantity}:${String(v.reason || "").trim().toLowerCase()}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const variant = v.variant ? await variantByLabel(String(v.item), String(v.variant)) : undefined;
      const row = await insertAdjustment({
        storeId: String(v.store), itemId: String(v.item), variantId: variant?.id ?? null,
        adjustmentDate: String(v.adjustmentDate), quantity: Number(v.quantity), reason: String(v.reason),
      }, ctx.actor.id);
      return { recordId: row.id, summary: `Adjustment ${v.quantity} × ${v.item} in ${v.store}` };
    },
  },
  {
    id: "structures", label: "Structures", description: "Structures with work components (spec §13). Up to three components per row, each with its planned weight in tonnes.",
    supported: true, recordType: "Structure", naturalKeyLabel: "Structure reference (per company)", order: 25,
    fields: [
      COMPANY(),
      STR("reference", "Reference", { required: true, example: "T-421" }),
      LBL("type", "Structure Type", "STRUCTURE_TYPE", { required: true, example: "Tower" }),
      F("project", "Project", "project"),
      STR("location", "Location"),
      NUM("totalWeight", "Total Weight (t)", { required: true, example: "32" }),
      LBL("component1", "Work Component 1", "WORK_COMPONENT", { example: "Base Erection" }),
      NUM("weight1", "Planned Weight 1 (t)"),
      LBL("component2", "Work Component 2", "WORK_COMPONENT"),
      NUM("weight2", "Planned Weight 2 (t)"),
      LBL("component3", "Work Component 3", "WORK_COMPONENT"),
      NUM("weight3", "Planned Weight 3 (t)"),
    ],
    example: { Company: "TAICON", Reference: "T-421", "Structure Type": "Tower", "Total Weight (t)": "32", "Work Component 1": "Base Erection", "Planned Weight 1 (t)": "12" },
    validate: async (v) => {
      const comps = [1, 2, 3].filter((i) => v[`component${i}`]).map((i) => ({
        componentId: String(v[`component${i}`]),
        plannedWeight: typeof v[`weight${i}`] === "number" ? v[`weight${i}`] as number : null,
      }));
      if (comps.length === 0) return "At least one work component is required";
      const { error } = await resolveComponents(comps);
      if (error) return error;
      return await validateStructureInput({
        reference: String(v.reference), typeId: String(v.type), companyId: String(v.company),
        projectId: v.project ? String(v.project) : null, location: v.location ? String(v.location) : null,
        totalWeight: Number(v.totalWeight), components: comps,
      });
    },
    duplicateKey: (v) => `struct:${v.company}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM structures WHERE company_id = ? AND LOWER(reference) = LOWER(?)", String(v.company), String(v.reference)) ? `A structure with reference "${v.reference}" already exists for this company` : null,
    insert: async (v, ctx) => {
      const comps = [1, 2, 3].filter((i) => v[`component${i}`]).map((i) => ({
        componentId: String(v[`component${i}`]),
        plannedWeight: typeof v[`weight${i}`] === "number" ? v[`weight${i}`] as number : null,
      }));
      const { resolved } = await resolveComponents(comps);
      const row = await insertStructure({
        reference: String(v.reference), typeId: String(v.type), companyId: String(v.company),
        projectId: v.project ? String(v.project) : null, location: v.location ? String(v.location) : null,
        totalWeight: Number(v.totalWeight), components: comps,
      }, resolved, ctx.actor.id);
      return { recordId: row.id, summary: `Created structure ${v.reference}` };
    },
  },
  {
    id: "structure-progress", label: "Structure progress", description: "Progress entries (spec §13). Progress only — a claim never creates progress and progress never creates money.",
    supported: true, recordType: "StructureProgressEntry", naturalKeyLabel: "Structure + component + date + status", order: 26, dateField: "progressDate",
    fields: [
      COMPANY(),
      F("structure", "Structure", "structure", { required: true, example: "Tower 124" }),
      LBL("component", "Work Component", "WORK_COMPONENT"),
      DATE("progressDate", "Progress Date", { required: true, example: "2026-11-10" }),
      OPT("status", "Status", PROG_OPTS, { required: true }),
      STR("note", "Note"),
    ],
    example: { Structure: "Tower 124", "Work Component": "Base Erection", "Progress Date": "2026-11-10", Status: "Complete" },
    validate: async (v) => await validateProgressInput({
      structureId: String(v.structure), componentId: v.component ? String(v.component) : null,
      progressDate: String(v.progressDate), status: v.status as "NOT_STARTED" | "PARTIALLY_COMPLETE" | "COMPLETE",
      note: v.note ? String(v.note) : null,
    }),
    duplicateKey: (v) => `prog:${v.structure}:${String(v.component || "")}:${v.progressDate}:${v.status}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const row = await insertProgressEntry({
        structureId: String(v.structure), componentId: v.component ? String(v.component) : null,
        progressDate: String(v.progressDate), status: v.status as "NOT_STARTED" | "PARTIALLY_COMPLETE" | "COMPLETE",
        note: v.note ? String(v.note) : null,
      }, ctx.actor.id);
      return { recordId: row.id, summary: `Progress ${v.status} for ${v.structure} on ${v.progressDate}` };
    },
  },
  {
    id: "structure-claims", label: "Structure claims", description: "Claims / payments received (spec §13) — project revenue, not progress.",
    supported: true, recordType: "StructureClaim", naturalKeyLabel: "Structure + date + amount + reference", order: 27, amountField: "amount", dateField: "claimDate",
    fields: [
      COMPANY(),
      F("structure", "Structure", "structure", { required: true, example: "Tower 124" }),
      LBL("component", "Work Component", "WORK_COMPONENT"),
      DATE("claimDate", "Claim Date", { required: true, example: "2026-11-09" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "25000" }),
      STR("description", "Description"), STR("reference", "Reference"),
    ],
    example: { Structure: "Tower 124", "Claim Date": "2026-11-09", "Amount (SAR)": "25000", Reference: "CLM-001" },
    validate: async (v) => await validateClaimInput({
      structureId: String(v.structure), componentId: v.component ? String(v.component) : null,
      claimDate: String(v.claimDate), amount: Number(v.amount),
      description: v.description ? String(v.description) : null, reference: v.reference ? String(v.reference) : null,
      attachmentFileId: null,
    }),
    duplicateKey: (v) => `claim:${v.structure}:${v.claimDate}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.reference && await dbExists("SELECT id FROM structure_claims WHERE structure_id = ? AND reference = ?", String(v.structure), String(v.reference)) ? `A claim with reference "${v.reference}" already exists for this structure` : null,
    insert: async (v, ctx) => {
      const row = await insertClaim({
        structureId: String(v.structure), componentId: v.component ? String(v.component) : null,
        claimDate: String(v.claimDate), amount: Number(v.amount),
        description: v.description ? String(v.description) : null, reference: v.reference ? String(v.reference) : null,
        attachmentFileId: null,
      }, ctx.actor.id);
      return { recordId: row.id, summary: `Claim SAR ${v.amount} for ${v.structure} on ${v.claimDate}` };
    },
  },
  {
    id: "budgets", label: "Budgets", description: "Monthly budgets per category (spec §14). One per company/project/category/month.",
    supported: true, recordType: "Budget", naturalKeyLabel: "Company + project + category + month", order: 28, amountField: "amount", dateField: "month",
    fields: [
      COMPANY(), F("project", "Project", "project"),
      F("category", "Category", "label", { required: true, masterTypes: ["EXPENSE_CATEGORY", "GA_CATEGORY"], example: "Diesel" }),
      F("month", "Month", "month", { required: true, example: "2026-11" }),
      MONEY("amount", "Budget (SAR)", { required: true, example: "1000" }),
    ],
    example: { Company: "TAICON", Category: "Diesel", Month: "2026-11", "Budget (SAR)": "1000" },
    duplicateKey: (v) => `budget:${v.company}:${String(v.project || "")}:${v.category}:${v.month}`,
    duplicateCheck: async (v) => await dbExists("SELECT id FROM budgets WHERE company_id = ? AND COALESCE(project_id, '') = COALESCE(?, '') AND category_id = ? AND month = ?", String(v.company), v.project ? String(v.project) : null, String(v.category), String(v.month)) ? `A budget already exists for this category and month` : null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare("INSERT INTO budgets (id, company_id, project_id, category_id, month, amount, created_by_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, v.company, v.project || null, v.category, v.month, round2(Number(v.amount)), ctx.actor.id, now, now);
      return { recordId: id, summary: `Budget SAR ${v.amount} for ${v.month}` };
    },
  },
  {
    id: "manual-ledger-entries", label: "Manual ledger entries (P&L source)", description: "Other money-in/out transactions with no owning module (spec §8) — the P&L source transactions. A wrong entry is corrected with a reversing entry, never edited.",
    supported: true, recordType: "ManualLedgerEntry", naturalKeyLabel: "Date + direction + category + amount + reference", order: 29, amountField: "amount", dateField: "entryDate",
    fields: [
      COMPANY(), F("project", "Project", "project"),
      OPT("direction", "Direction", [
        { label: "Money In", value: "IN" }, { label: "Money Out", value: "OUT" },
      ], { required: true }),
      STR("category", "Category", { required: true, example: "Other approved project income" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "5000" }),
      DATE("entryDate", "Entry Date", { required: true, example: "2026-11-12" }),
      STR("party", "Party"), STR("reference", "Reference"),
      LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD"),
      STR("notes", "Notes"),
    ],
    example: { Company: "TAICON", Direction: "Money In", Category: "Other approved project income", "Amount (SAR)": "5000", "Entry Date": "2026-11-12" },
    duplicateKey: (v) => `manual:${v.company}:${v.entryDate}:${v.direction}:${String(v.category || "").trim().toLowerCase()}:${v.amount}:${String(v.reference || "").trim().toLowerCase()}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO manual_ledger_entries (id, company_id, project_id, direction, category, amount, entry_date, party, reference, payment_method_id, notes, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.company, v.project || null, v.direction, v.category, round2(Number(v.amount)), v.entryDate, v.party || null, v.reference || null, v.paymentMethod || null, v.notes || null, ctx.actor.id, now, now);
      return { recordId: id, summary: `Manual ledger entry ${v.direction} SAR ${v.amount} on ${v.entryDate}` };
    },
  },
  {
    id: "external-rental-income", label: "External rental income", description: "Income from renting a company asset out (spec §11). Marks the asset externally rented, so those days count as utilised, not idle.",
    supported: true, recordType: "ExternalRentalIncome", naturalKeyLabel: "Equipment + rental from + amount", order: 30, amountField: "amount", dateField: "rentalFrom",
    fields: [
      F("equipment", "Equipment Code", "equipment", { required: true, example: "EQ-0002" }),
      DATE("rentalFrom", "Rental From", { required: true, example: "2026-11-01" }),
      DATE("rentalTo", "Rental To", { required: true, example: "2026-11-05" }),
      MONEY("amount", "Amount (SAR)", { required: true, example: "12000" }),
      STR("renter", "Renter"), STR("reference", "Reference"),
      LBL("paymentMethod", "Payment Method", "PAYMENT_METHOD"),
      STR("notes", "Notes"),
    ],
    example: { "Equipment Code": "EQ-0002", "Rental From": "2026-11-01", "Rental To": "2026-11-05", "Amount (SAR)": "12000", Renter: "Subcontractor" },
    validate: (v) => v.rentalFrom && v.rentalTo && String(v.rentalFrom) > String(v.rentalTo) ? "Rental From must not be after Rental To" : null,
    duplicateKey: (v) => `extrent:${v.equipment}:${v.rentalFrom}:${v.amount}`,
    duplicateCheck: null,
    insert: async (v, ctx) => {
      const db = getDb(); const id = cuid(); const now = nowIso();
      await db.prepare(`INSERT INTO external_rental_income (id, equipment_id, rental_from, rental_to, amount, renter, reference, payment_method_id, notes, created_by_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, v.equipment, v.rentalFrom, v.rentalTo, round2(Number(v.amount)), v.renter || null, v.reference || null, v.paymentMethod || null, v.notes || null, ctx.actor.id, now, now);
      await db.prepare("UPDATE equipment SET external_rental = 1, updated_at = ? WHERE id = ?").run(now, v.equipment);
      return { recordId: id, summary: `External rental income SAR ${v.amount} for ${v.equipment}` };
    },
  },
  {
    id: "company-documents", label: "Company documents", description: "Company documents (spec §4). Same-type replacement rule: a new document deactivates the old one of that type for the company.",
    supported: true, recordType: "CompanyDocument", naturalKeyLabel: "Company + document type + number", order: 31,
    fields: [
      COMPANY(),
      LBL("documentType", "Document Type", "DOCUMENT_TYPE", { required: true, example: "CR" }),
      STR("documentNumber", "Document Number"), DATE("issueDate", "Issue Date"), DATE("expiryDate", "Expiry Date"),
    ],
    example: { Company: "TAICON", "Document Type": "CR", "Document Number": "1010123456", "Expiry Date": "2027-06-01" },
    validate: (v) => v.issueDate && v.expiryDate && String(v.issueDate) > String(v.expiryDate) ? "Issue date must not be after expiry date" : null,
    duplicateKey: (v) => `compdoc:${v.company}:${v.documentType}:${String(v.documentNumber || "").trim().toLowerCase()}`,
    duplicateCheck: async (v) => v.documentNumber && await dbExists("SELECT id FROM company_documents WHERE company_id = ? AND document_type_id = ? AND document_number = ? AND is_active = 1", String(v.company), String(v.documentType), String(v.documentNumber)) ? `An active company document of this type with number "${v.documentNumber}" already exists` : null,
    insert: async (v, ctx) => {
      const row = await insertCompanyDocument({
        companyId: String(v.company), documentTypeId: String(v.documentType),
        documentNumber: v.documentNumber ? String(v.documentNumber) : null,
        issueDate: v.issueDate ? String(v.issueDate) : null, expiryDate: v.expiryDate ? String(v.expiryDate) : null,
        fileId: null,
      }, ctx.actor.id);
      return { recordId: row.id, summary: `Added company document ${v.documentType} for ${v.company}` };
    },
  },
  {
    id: "payroll-runs", label: "Payroll runs", description: "Computed from attendance + salary profiles + advances + deductions (spec §6.3). Import those inputs instead; a run is generated in Payroll.",
    supported: false, stubReason: "A payroll run is computed, not stored history: import salary profiles, attendance, advances and deductions, then generate the run in Payroll. Importing computed net salaries would let the run and its inputs disagree.", recordType: "PayrollRun", naturalKeyLabel: "Company + month", order: 32, fields: [],
    example: {}, duplicateKey: () => null, insert: () => { throw new Error("Payroll runs are not importable"); },
  },
  {
    id: "equipment-timesheets", label: "Equipment timesheets", description: "Generated snapshots from equipment attendance (spec §10). Import equipment attendance instead; timesheets are generated in the Timesheets register.",
    supported: false, stubReason: "A timesheet is a generated snapshot of a month's equipment attendance. Importing snapshot totals would let the timesheet and the attendance behind it disagree.", recordType: "EquipmentTimesheet", naturalKeyLabel: "Equipment + month", order: 33, fields: [],
    example: {}, duplicateKey: () => null, insert: () => { throw new Error("Timesheets are not importable"); },
  },
  {
    id: "employee-holdings", label: "Employee holdings (held items)", description: "Derived: Issued − Returned per employee/item (spec §12). Import issues and returns instead.",
    supported: false, stubReason: "Holdings are derived from issues minus returns. There is no holdings table to import into.", recordType: "Holding", naturalKeyLabel: "Employee + item", order: 34, fields: [],
    example: {}, duplicateKey: () => null, insert: () => { throw new Error("Holdings are derived, not importable"); },
  },
  {
    id: "ledger", label: "Ledger / P&L", description: "Computed view over the source transactions (spec §8/§14). Import the source transactions instead.",
    supported: false, stubReason: "The ledger is a computed view (Chunk 7) — there is no ledger table. Import expenses, claims, vendor payments, manual entries and the other source transactions and the ledger/P&L follow automatically.", recordType: "MoneyEvent", naturalKeyLabel: "—", order: 35, fields: [],
    example: {}, duplicateKey: () => null, insert: () => { throw new Error("The ledger is a computed view, not importable"); },
  },
);

export const IMPORT_GROUP_ORDER = [...IMPORT_GROUPS].sort((a, b) => a.order - b.order);

export function getImportGroup(id: string): GroupDef | undefined {
  return IMPORT_GROUPS.find((g) => g.id === id);
}

// ---------------------------------------------------------------------------
// Column mapping, validation (dry run) and confirm
// ---------------------------------------------------------------------------

export function suggestMapping(headers: string[], group: GroupDef): Record<string, string | null> {
  const byNorm = new Map<string, string>();
  for (const h of headers) byNorm.set(normHeader(h), h);
  const out: Record<string, string | null> = {};
  for (const f of group.fields) {
    const candidates = [f.header, ...(f.aliases || [])];
    let hit: string | null = null;
    for (const c of candidates) {
      if (byNorm.has(normHeader(c))) { hit = byNorm.get(normHeader(c))!; break; }
    }
    // Last resort: a header whose normalised form contains the field's
    // normalised header (e.g. "Employee Name" for "Employee ID" is NOT
    // a match — containment is only tried when the header is longer and
    // starts with the field header).
    if (!hit) {
      const want = normHeader(f.header);
      for (const h of headers) {
        const nh = normHeader(h);
        if (nh.startsWith(want + " ") || nh === want) { hit = h; break; }
      }
    }
    out[f.key] = hit;
  }
  return out;
}

export interface RowIssue { field: string; message: string }
export interface ValidatedRow {
  rowNo: number;
  values: Resolved;
  errors: string[];
  duplicate: boolean;
  duplicateMessage: string | null;
  unmapped: { field: string; value: string }[];
  naturalKey: string | null;
  amount: number | null;
  month: string | null;
}
export interface ValidationResult {
  rows: ValidatedRow[];
  total: number;
  ok: number;
  failed: number;
  duplicates: number;
  unmappedValues: { field: string; value: string; rows: number[] }[];
  fileTotals: { months: Record<string, { count: number; amount: number }>; totalAmount: number };
  preview: { rowNo: number; summary: string }[];
}

async function resolveField(f: FieldDef, raw: string, companyId: string | null, errors: string[], unmapped: { field: string; value: string }[]): Promise<unknown> {
  const v = raw === undefined || raw === null ? "" : String(raw).trim();
  if (v === "") return null;
  switch (f.type) {
    case "string": return v;
    case "number": case "money": {
      const n = parseNumber(v);
      if (n === null) { errors.push(`${f.header} must be a number, got "${v}"`); return null; }
      return n;
    }
    case "date": {
      const d = parseDate(v);
      if (!d) { errors.push(`${f.header} must be a date (YYYY-MM-DD, DD/MM/YYYY or "06 Dec 2026"), got "${v}"`); return null; }
      return d;
    }
    case "month": {
      const m = parseMonth(v);
      if (!m) { errors.push(`${f.header} must be a month (YYYY-MM), got "${v}"`); return null; }
      return m;
    }
    case "bool": {
      const b = parseBool(v);
      if (b === null) { errors.push(`${f.header} must be Yes or No, got "${v}"`); return null; }
      return b;
    }
    case "label": {
      const types = f.masterTypes || (f.masterType ? [f.masterType] : []);
      for (const t of types) {
        const hit = await masterByLabel(t, v);
        if (hit) return hit.id;
      }
      unmapped.push({ field: f.header, value: v });
      errors.push(`${f.header} "${v}" is not in Master Data (${types.join(" / ")}) — add it in Master Data first, or fix the spelling`);
      return null;
    }
    case "option": {
      const want = v.toLowerCase();
      const hit = (f.options || []).find((o) => o.label.toLowerCase() === want || o.value.toLowerCase() === want);
      if (!hit) { errors.push(`${f.header} must be one of ${(f.options || []).map((o) => o.label).join(", ")}, got "${v}"`); return null; }
      return hit.value;
    }
    case "company": {
      const hit = await companyByName(v);
      if (!hit) { errors.push(`Company "${v}" not found — import companies first`); return null; }
      return hit.id;
    }
    case "project": {
      if (!companyId) { errors.push(`Project "${v}" cannot be resolved without a company`); return null; }
      const hit = await projectByCodeOrName(v, companyId);
      if (!hit) { errors.push(`Project "${v}" not found in this company`); return null; }
      return hit.id;
    }
    case "employee": {
      const hit = await employeeByCodeOrName(v);
      if (!hit) { errors.push(`Employee "${v}" not found — import employees first`); return null; }
      return hit.id;
    }
    case "vendor": {
      if (!companyId) { errors.push(`Vendor "${v}" cannot be resolved without a company`); return null; }
      const hit = await vendorByName(v, companyId);
      if (!hit) { errors.push(`Vendor "${v}" not found in this company — import vendors first`); return null; }
      return hit.id;
    }
    case "equipment": {
      const hit = await equipmentByCodeOrReg(v);
      if (!hit) { errors.push(`Equipment "${v}" not found — import equipment first`); return null; }
      return hit.id;
    }
    case "item": {
      if (!companyId) { errors.push(`Item "${v}" cannot be resolved without a company`); return null; }
      const hit = await itemByName(v, companyId);
      if (!hit) { errors.push(`Item "${v}" not found in this company — import inventory items first`); return null; }
      return hit.id;
    }
    case "store": {
      if (!companyId) { errors.push(`Store "${v}" cannot be resolved without a company`); return null; }
      const hit = await storeByName(v, companyId);
      if (!hit) { errors.push(`Store "${v}" not found in this company — import inventory stores first`); return null; }
      return hit.id;
    }
    case "structure": {
      if (!companyId) { errors.push(`Structure "${v}" cannot be resolved without a company`); return null; }
      const hit = await structureByRef(v, companyId);
      if (!hit) { errors.push(`Structure "${v}" not found in this company — import structures first`); return null; }
      return hit.id;
    }
    case "allocation": {
      if (!companyId) { errors.push(`Petty-cash allocation "${v}" cannot be resolved without a company`); return null; }
      const hit = await allocationByRef(v, companyId);
      if (!hit) { errors.push(`Petty-cash allocation with reference "${v}" not found — import petty cash first`); return null; }
      return hit.id;
    }
  }
}

/** Assign provisional codes to rows that left the code blank, so the
 *  dry run and the confirm assign the same codes. Employees: EMP-####;
 *  equipment: EQ-####. Deterministic — recomputed from the live maximum
 *  each time, so a confirm after another import re-validates instead of
 *  silently reusing a code. */
async function assignAutoCodes(group: GroupDef, rows: Record<string, string>[], mapping: Record<string, string | null>): Promise<void> {
  const codeKey = group.id === "employees" ? "employeeCode" : group.id === "equipment" ? "equipmentCode" : null;
  if (!codeKey) return;
  const header = mapping[codeKey];
  if (!header) return;
  const prefix = group.id === "employees" ? "EMP-" : "EQ-";
  const table = group.id === "employees" ? "employees" : "equipment";
  const col = group.id === "employees" ? "employee_code" : "equipment_code";
  const row = await getDb().prepare(`SELECT MAX(CAST(SUBSTR(${col}, ${prefix.length + 1}) AS INTEGER)) AS n FROM ${table} WHERE ${col} LIKE ?`).get(`${prefix}%`) as { n: number | null };
  let next = (row?.n ?? 0) + 1;
  for (const r of rows) {
    if (!String(r[header] || "").trim()) {
      r[header] = `${prefix}${String(next).padStart(4, "0")}`;
      next++;
    }
  }
}

export async function validateRows(
  group: GroupDef, rows: Record<string, string>[], mapping: Record<string, string | null>
): Promise<ValidationResult> {
  const work = rows.map((r) => ({ ...r }));
  await assignAutoCodes(group, work, mapping);
  const seen = new Map<string, number>();
  const unmappedMap = new Map<string, { field: string; value: string; rows: number[] }>();
  const out: ValidatedRow[] = [];
  const fileTotals: ValidationResult["fileTotals"] = { months: {}, totalAmount: 0 };
  for (let idx = 0; idx < work.length; idx++) {
    const rawRow = work[idx];
    const rowNo = idx + 2; // spreadsheet row: header is row 1
    const errors: string[] = [];
    const unmapped: { field: string; value: string }[] = [];
    const values: Resolved = { __raw: {} as Record<string, string> };
    let companyId: string | null = null;
    for (const f of group.fields) {
      const header = mapping[f.key];
      const raw = header ? String(rawRow[header] ?? "") : "";
      values.__raw[f.key] = raw;
      if (raw.trim() === "") {
        if (f.required) errors.push(`${f.header} is required`);
        else if (f.type === "company" && f.defaultCompany) {
          try { values[f.key] = await defaultCompanyId(); companyId = values[f.key]; } catch (e) { errors.push(String((e as Error).message)); }
        } else values[f.key] = null;
        continue;
      }
      const resolved = await resolveField(f, raw, companyId, errors, unmapped);
      values[f.key] = resolved;
      if (f.type === "company" && typeof resolved === "string") companyId = resolved;
    }
    // Group-level validation (VAT, balances, stock, component rules).
    if (errors.length === 0 && group.validate) {
      const err = await group.validate(values);
      if (err) errors.push(err);
    }
    // Duplicate detection: in-file first, then against the live register.
    let duplicate = false;
    let duplicateMessage: string | null = null;
    let naturalKey: string | null = null;
    if (errors.length === 0) {
      naturalKey = group.duplicateKey(values);
      if (naturalKey) {
        if (seen.has(naturalKey)) {
          duplicate = true;
          duplicateMessage = `Duplicate in file: same ${group.naturalKeyLabel} as row ${seen.get(naturalKey)}`;
        } else seen.set(naturalKey, rowNo);
      }
      if (!duplicate && group.duplicateCheck) {
        const dbDup = await group.duplicateCheck(values);
        if (dbDup) { duplicate = true; duplicateMessage = `Duplicate: ${dbDup}`; }
      }
    }
    for (const u of unmapped) {
      const k = `${u.field}::${u.value}`;
      const hit = unmappedMap.get(k) || { field: u.field, value: u.value, rows: [] };
      hit.rows.push(rowNo);
      unmappedMap.set(k, hit);
    }
    // File totals (from the raw amounts, so the reconciliation can
    // compare the file's own totals with what was actually imported).
    const amountField = group.amountField;
    const dateField = group.dateField;
    let amount: number | null = null;
    let month: string | null = null;
    if (amountField && typeof values[amountField] === "number") amount = round2(values[amountField]);
    if (group.id === "expenses" || group.id === "company-g-and-a") {
      const total = typeof values.totalAmount === "number" ? values.totalAmount
        : typeof values.baseAmount === "number" ? round2(values.baseAmount * (values.taxType === "VAT" ? 1 + (typeof values.vatRate === "number" ? values.vatRate : 15) / 100 : 1)) : null;
      amount = total === null ? null : round2(total);
    }
    if (group.id === "inventory-receipts" && typeof values.quantity === "number" && typeof values.unitCost === "number") {
      amount = round2(values.quantity * values.unitCost);
    }
    if (dateField && typeof values[dateField] === "string") month = String(values[dateField]).slice(0, 7);
    if (amount !== null && month) {
      const m = fileTotals.months[month] || { count: 0, amount: 0 };
      m.count++; m.amount = round2(m.amount + amount);
      fileTotals.months[month] = m;
      fileTotals.totalAmount = round2(fileTotals.totalAmount + amount);
    }
    out.push({ rowNo, values, errors, duplicate, duplicateMessage, unmapped, naturalKey, amount, month });
  }
  const ok = out.filter((r) => r.errors.length === 0 && !r.duplicate).length;
  const duplicates = out.filter((r) => r.duplicate).length;
  const failed = out.length - ok - duplicates;
  const preview = out.filter((r) => r.errors.length === 0 && !r.duplicate).slice(0, 10).map((r) => ({
    rowNo: r.rowNo,
    summary: `${group.label} — ${r.naturalKey || `row ${r.rowNo}`}${r.amount !== null ? ` — SAR ${r.amount.toLocaleString("en-US")}` : ""}`,
  }));
  return {
    rows: out, total: out.length, ok, failed, duplicates,
    unmappedValues: [...unmappedMap.values()],
    fileTotals, preview,
  };
}

// ---------------------------------------------------------------------------
// Import runs (the record of an import)
// ---------------------------------------------------------------------------

export interface ImportRunRow {
  id: string; file_name: string; entity: string; sheet: string | null;
  status: string; headers_json: string; parsed_json: string;
  mapping_json: string | null; validation_json: string | null; reconciliation_json: string | null;
  rows_total: number; rows_ok: number; rows_failed: number; rows_duplicate: number;
  created_by_id: string | null; created_at: string; updated_at: string;
}

export async function getImportRun(id: string): Promise<ImportRunRow | undefined> {
  return await getDb().prepare("SELECT * FROM import_runs WHERE id = ?").get(id) as unknown as ImportRunRow | undefined;
}

export async function listImportRuns(): Promise<ImportRunRow[]> {
  return await getDb().prepare("SELECT * FROM import_runs ORDER BY created_at DESC, id DESC").all() as unknown as ImportRunRow[];
}

export async function createImportRun(input: {
  fileName: string; entity: string; sheet: string | null;
  headers: string[]; rows: Record<string, string>[];
  sheets: string[]; sheetsData: Record<string, ParsedSheet>;
  createdById: string | null;
}): Promise<ImportRunRow> {
  const db = getDb(); const id = cuid(); const now = nowIso();
  await db.prepare(`INSERT INTO import_runs (id, file_name, entity, sheet, status, headers_json, parsed_json, rows_total, created_by_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?)`)
    .run(id, input.fileName, input.entity, input.sheet, JSON.stringify(input.headers),
      JSON.stringify({ sheets: input.sheets, data: input.sheetsData }), input.rows.length, input.createdById, now, now);
  return (await getImportRun(id))!;
}

/** Rows of the run's currently selected sheet. */
export function runSheetRows(run: ImportRunRow): { headers: string[]; rows: Record<string, string>[] } {
  const parsed = JSON.parse(run.parsed_json || "{}") as { sheets?: string[]; data?: Record<string, ParsedSheet> };
  if (Array.isArray((parsed as unknown as unknown[]))) {
    // Legacy shape (plain array) — kept for safety, not written any more.
    return { headers: JSON.parse(run.headers_json || "[]"), rows: parsed as unknown as Record<string, string>[] };
  }
  const sheet = run.sheet || parsed.sheets?.[0] || "Sheet1";
  const data = parsed.data?.[sheet];
  if (data) return data;
  return { headers: JSON.parse(run.headers_json || "[]"), rows: [] };
}

export function runSheets(run: ImportRunRow): string[] {
  const parsed = JSON.parse(run.parsed_json || "{}") as { sheets?: string[] };
  return parsed.sheets || [run.sheet || "Sheet1"];
}

export function runPublic(run: ImportRunRow): Record<string, unknown> {
  const { rows } = runSheetRows(run);
  return {
    id: run.id, fileName: run.file_name, entity: run.entity, sheet: run.sheet,
    sheets: runSheets(run),
    status: run.status, headers: JSON.parse(run.headers_json || "[]"),
    rowsTotal: run.rows_total, rowsOk: run.rows_ok, rowsFailed: run.rows_failed, rowsDuplicate: run.rows_duplicate,
    mapping: run.mapping_json ? JSON.parse(run.mapping_json) : null,
    validation: run.validation_json ? JSON.parse(run.validation_json) : null,
    reconciliation: run.reconciliation_json ? JSON.parse(run.reconciliation_json) : null,
    createdAt: run.created_at, updatedAt: run.updated_at,
    rowCount: rows.length,
  };
}

export async function listImportRowRefs(runId: string): Promise<{ source_row: number; record_type: string; record_id: string | null; migration_ref: string; status: string; error: string | null }[]> {
  return await getDb().prepare("SELECT source_row, record_type, record_id, migration_ref, status, error FROM import_rows WHERE run_id = ? ORDER BY source_row").all(runId) as unknown as { source_row: number; record_type: string; record_id: string | null; migration_ref: string; status: string; error: string | null }[];
}

/** Confirm an import: re-validates the stored file + mapping (so a
 *  duplicate created between validate and confirm is caught), writes
 *  only the valid rows, records one import_rows row per source row with
 *  its migration reference, and writes one audit entry for the run. */
export async function confirmImport(run: ImportRunRow, actor: SessionUser): Promise<{ run: ImportRunRow; imported: number; failed: number; duplicates: number }> {
  const group = getImportGroup(run.entity);
  if (!group) throw new Error(`Unknown entity group "${run.entity}"`);
  if (!group.supported) throw new Error(`${group.label} is not importable: ${group.stubReason}`);
  if (!run.mapping_json) throw new Error("Validate this import first — no column mapping is saved on the run");
  const mapping = JSON.parse(run.mapping_json) as Record<string, string | null>;
  const { rows } = runSheetRows(run);
  const validation = await validateRows(group, rows, mapping);
  const db = getDb();
  const ctx: ImportCtx = { actor, fileName: run.file_name, sheet: run.sheet };
  let imported = 0, failed = 0, duplicates = 0;
  const importedMonths: Record<string, { count: number; amount: number }> = {};
  let importedTotal = 0;
  await db.prepare("DELETE FROM import_rows WHERE run_id = ?").run(run.id);
  for (const r of validation.rows) {
    const ref = migrationRef(run.file_name, run.sheet, r.rowNo);
    if (r.duplicate) {
      duplicates++;
      await db.prepare("INSERT INTO import_rows (id, run_id, source_row, entity, record_type, record_id, migration_ref, status, error, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 'DUPLICATE', ?, ?)")
        .run(cuid(), run.id, r.rowNo, run.entity, group.recordType, ref, r.duplicateMessage, nowIso());
      continue;
    }
    if (r.errors.length > 0) {
      failed++;
      await db.prepare("INSERT INTO import_rows (id, run_id, source_row, entity, record_type, record_id, migration_ref, status, error, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 'FAILED', ?, ?)")
        .run(cuid(), run.id, r.rowNo, run.entity, group.recordType, ref, r.errors.join("; "), nowIso());
      continue;
    }
    try {
      const { recordId, summary } = await group.insert(r.values, ctx);
      imported++;
      if (r.amount !== null && r.month) {
        const m = importedMonths[r.month] || { count: 0, amount: 0 };
        m.count++; m.amount = round2(m.amount + r.amount);
        importedMonths[r.month] = m;
        importedTotal = round2(importedTotal + r.amount);
      }
      await db.prepare("INSERT INTO import_rows (id, run_id, source_row, entity, record_type, record_id, migration_ref, status, error, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'IMPORTED', NULL, ?)")
        .run(cuid(), run.id, r.rowNo, run.entity, group.recordType, recordId, ref, nowIso());
      void summary;
    } catch (e) {
      failed++;
      await db.prepare("INSERT INTO import_rows (id, run_id, source_row, entity, record_type, record_id, migration_ref, status, error, created_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 'FAILED', ?, ?)")
        .run(cuid(), run.id, r.rowNo, run.entity, group.recordType, ref, String((e as Error).message || e), nowIso());
    }
  }
  const reconciliation = await buildReconciliation(group, validation, importedMonths, importedTotal, run);
  const now = nowIso();
  await db.prepare("UPDATE import_runs SET status = 'COMPLETED', rows_ok = ?, rows_failed = ?, rows_duplicate = ?, validation_json = ?, reconciliation_json = ?, updated_at = ? WHERE id = ?")
    .run(imported, failed, duplicates, JSON.stringify({
      total: validation.total, ok: validation.ok, failed: validation.failed, duplicates: validation.duplicates,
      unmappedValues: validation.unmappedValues, fileTotals: validation.fileTotals,
      rows: validation.rows.map((r) => ({ rowNo: r.rowNo, errors: r.errors, duplicate: r.duplicate, duplicateMessage: r.duplicateMessage })),
    }), JSON.stringify(reconciliation), now, run.id);
  await writeAudit({
    actor, action: "CREATE", recordType: "ImportRun", recordId: run.id,
    summary: `Imported ${group.label} from ${run.file_name}: ${imported} imported, ${failed} failed, ${duplicates} duplicates`,
    newValue: { entity: run.entity, fileName: run.file_name, imported, failed, duplicates },
  });
  return { run: (await getImportRun(run.id))!, imported, failed, duplicates };
}

/** Reconciliation: the file's own month totals vs what was actually
 *  imported, plus the live balances the import affects (vendor
 *  payable/paid, petty-cash remaining). A mismatch is reported, never
 *  hidden — it means rows failed, were duplicates, or the source
 *  totals were wrong. */
export async function buildReconciliation(
  group: GroupDef, validation: ValidationResult,
  importedMonths: Record<string, { count: number; amount: number }>, importedTotal: number,
  run: ImportRunRow
): Promise<Record<string, unknown>> {
  const months: Record<string, unknown> = {};
  const allMonths = new Set([...Object.keys(validation.fileTotals.months), ...Object.keys(importedMonths)]);
  for (const m of [...allMonths].sort()) {
    const file = validation.fileTotals.months[m] || { count: 0, amount: 0 };
    const imp = importedMonths[m] || { count: 0, amount: 0 };
    months[m] = {
      fileRows: file.count, fileAmount: file.amount,
      importedRows: imp.count, importedAmount: imp.amount,
      difference: round2(file.amount - imp.amount),
      balanced: Math.abs(file.amount - imp.amount) < 0.01,
    };
  }
  const balances: Record<string, unknown> = {};
  // Vendor balances for vendors named in the file (payments, advances,
  // deductions): payable / paid / balance per month, from vendorAccount.
  if (["vendor-payments", "vendor-advances", "vendor-deductions"].includes(group.id)) {
    const vendorIds = new Set<string>();
    for (const r of validation.rows) {
      if (typeof r.values.vendor === "string") vendorIds.add(r.values.vendor);
    }
    const list: unknown[] = [];
    for (const vid of vendorIds) {
      const vendor = await getDb().prepare("SELECT name FROM vendors WHERE id = ?").get(vid) as { name: string } | undefined;
      for (const m of Object.keys(months)) {
        const acc = await vendorAccount(vid, m);
        list.push({ vendor: vendor?.name ?? vid, month: m, payable: acc.payable, paid: acc.paid, balance: acc.balance, grossRent: acc.grossRent });
      }
    }
    balances.vendors = list;
  }
  // Petty-cash remaining for allocations named in the file.
  if (["petty-cash", "expenses", "employee-advances"].includes(group.id)) {
    const allocIds = new Set<string>();
    for (const r of validation.rows) {
      if (group.id === "petty-cash" && typeof r.values.reference === "string") {
        const row = await getDb().prepare("SELECT id FROM petty_cash_allocations WHERE reference = ?").get(r.values.reference) as { id: string } | undefined;
        if (row) allocIds.add(row.id);
      }
      if (typeof r.values.allocation === "string") allocIds.add(r.values.allocation);
    }
    const list: unknown[] = [];
    for (const aid of allocIds) {
      const bal = await allocationBalance(aid);
      const alloc = await getDb().prepare("SELECT foreman_name, reference FROM petty_cash_allocations WHERE id = ?").get(aid) as { foreman_name: string; reference: string | null } | undefined;
      list.push({ allocation: alloc?.reference || alloc?.foreman_name || aid, foreman: alloc?.foreman_name, allocated: bal.allocated, spent: bal.spent, remaining: bal.remaining });
    }
    balances.pettyCash = list;
  }
  // Vendor over-payment flag: payments imported for a month whose
  // computed payable is smaller (rent accrual may still be missing).
  const warnings: string[] = [];
  if (group.id === "vendor-payments") {
    for (const r of validation.rows) {
      if (r.errors.length === 0 && !r.duplicate && typeof r.values.vendor === "string" && typeof r.values.month === "string") {
        const acc = await vendorAccount(r.values.vendor, r.values.month);
        if (typeof r.amount === "number" && r.amount > acc.payable) {
          warnings.push(`Row ${r.rowNo}: payment SAR ${r.amount} for ${r.values.month} exceeds the computed payable SAR ${acc.payable} — rent accrual for that month may not be imported yet; check the vendor account.`);
        }
      }
    }
  }
  return {
    entity: group.id, fileName: run.file_name,
    months, fileTotalAmount: validation.fileTotals.totalAmount, importedTotalAmount: importedTotal,
    totalDifference: round2(validation.fileTotals.totalAmount - importedTotal),
    balanced: Math.abs(validation.fileTotals.totalAmount - importedTotal) < 0.01,
    balances, warnings,
  };
}

/** Downloadable template: exact expected columns + one example row. */
export function templateCsv(group: GroupDef): string {
  const columns = group.fields.map((f) => f.header);
  const esc = (v: string) => /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  const exampleRow = columns.map((c) => esc(group.example[c] ?? "")).join(",");
  return columns.map(esc).join(",") + "\n" + exampleRow + "\n";
}

export function importGroupsPublic(): Record<string, unknown>[] {
  return IMPORT_GROUP_ORDER.map((g) => ({
    id: g.id, label: g.label, description: g.description, supported: g.supported,
    stubReason: g.stubReason || null, recordType: g.recordType, naturalKeyLabel: g.naturalKeyLabel,
    order: g.order, amountField: g.amountField || null, dateField: g.dateField || null,
    fields: g.fields.map((f) => ({
      key: f.key, header: f.header, required: !!f.required, type: f.type,
      masterType: f.masterType || f.masterTypes?.join("/") || null,
      options: f.options?.map((o) => o.label) || null, example: f.example,
    })),
  }));
}
