// Company documents register — Chunk 7 (spec §4, deferred from Chunk 1;
// no live page existed for it). One row per document per company.
// Document types reuse the shared DOCUMENT_TYPE master list — the spec
// §4 types (CR, Zakat, GOSI, Saudization, Chamber, Tax, National
// Address, Bank, VAT) are already seeded there, and Chief Admin can add
// configurable future types in Master Data. Expiry states reuse the
// Chunk 1 30-day engine (lib/expiry.ts). Adding a document of a type
// that already has an active one deactivates the old row (replacement,
// never delete — same rule as employee documents, Chunk 1).
import { getDb, cuid, nowIso } from "./db";
import { expiryState, daysToExpiry, type ExpiryState } from "./expiry";
import { isValidDate } from "./payroll";
import { validMasterValue } from "./finance";

/** Spec §4 company document types (all seeded in the DOCUMENT_TYPE
 *  master list). The register accepts any active DOCUMENT_TYPE value,
 *  not just these nine — future types are configurable. */
export const COMPANY_DOCUMENT_TYPES = [
  "CR",
  "Zakat",
  "GOSI",
  "Saudization",
  "Chamber",
  "Tax",
  "National Address",
  "Bank",
  "VAT",
] as const;

export interface CompanyDocumentRow {
  id: string;
  company_id: string;
  company_name: string | null;
  document_type_id: string;
  document_type_label: string | null;
  document_number: string | null;
  issue_date: string | null;
  expiry_date: string | null;
  file_id: string | null;
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
  expiry_state: ExpiryState | null;
  days_to_expiry: number | null;
}

export const COMPANY_DOCUMENT_SELECT = `
  d.*, c.name AS company_name, t.label AS document_type_label
  FROM company_documents d
  LEFT JOIN companies c ON c.id = d.company_id
  LEFT JOIN master_list_values t ON t.id = d.document_type_id
`;

function withExpiry(r: CompanyDocumentRow): CompanyDocumentRow {
  r.expiry_state = r.expiry_date ? expiryState(r.expiry_date) : null;
  r.days_to_expiry = r.expiry_date ? daysToExpiry(r.expiry_date) : null;
  return r;
}

export async function getCompanyDocument(id: string): Promise<CompanyDocumentRow | undefined> {
  const row = await getDb().prepare(`SELECT ${COMPANY_DOCUMENT_SELECT} WHERE d.id = ?`).get(id) as unknown as CompanyDocumentRow | undefined;
  return row ? withExpiry(row) : undefined;
}

export async function listCompanyDocuments(filters: { companyId?: string; state?: ExpiryState; includeInactive?: boolean } = {}): Promise<{
  documents: CompanyDocumentRow[];
  counts: { total: number; expired: number; urgent: number; expiringSoon: number; expiresToday: number; normal: number };
}> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("d.company_id = ?"); params.push(filters.companyId); }
  if (!filters.includeInactive) where.push("d.is_active = 1");
  const rows = await db
    .prepare(`SELECT ${COMPANY_DOCUMENT_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY d.expiry_date, d.created_at`)
    .all(...params) as unknown as CompanyDocumentRow[];
  const documents = rows.map(withExpiry);
  const counts = { total: documents.length, expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 };
  for (const d of documents) {
    if (d.expiry_state === "Expired") counts.expired += 1;
    else if (d.expiry_state === "Urgent") counts.urgent += 1;
    else if (d.expiry_state === "Expiring Soon") counts.expiringSoon += 1;
    else if (d.expiry_state === "Expires Today") counts.expiresToday += 1;
    else counts.normal += 1;
  }
  return {
    documents: filters.state ? documents.filter((d) => d.expiry_state === filters.state) : documents,
    counts,
  };
}

export interface CompanyDocumentInput {
  companyId: string;
  documentTypeId: string;
  documentNumber?: string | null;
  issueDate?: string | null;
  expiryDate?: string | null;
  fileId?: string | null;
}

export async function validateCompanyDocumentInput(input: CompanyDocumentInput): Promise<string | null> {
  const db = getDb();
  const company = await db.prepare("SELECT id FROM companies WHERE id = ?").get(input.companyId) as { id: string } | undefined;
  if (!company) return "Company not found";
  if (!await validMasterValue(input.documentTypeId, "DOCUMENT_TYPE")) return "Document type must be an active document type";
  if (input.issueDate && !isValidDate(input.issueDate)) return "issueDate must be YYYY-MM-DD";
  if (input.expiryDate && !isValidDate(input.expiryDate)) return "expiryDate must be YYYY-MM-DD";
  if (input.issueDate && input.expiryDate && input.issueDate > input.expiryDate) return "Issue date must not be after expiry date";
  if (input.fileId) {
    const f = await db.prepare("SELECT id FROM file_assets WHERE id = ?").get(input.fileId) as { id: string } | undefined;
    if (!f) return "File not found";
  }
  return null;
}

/** Insert a company document. A document of a type that already has an
 *  active document for the company replaces it: the old row is
 *  deactivated, never deleted. The caller writes the audit entry. */
export async function insertCompanyDocument(input: CompanyDocumentInput, createdById: string | null): Promise<CompanyDocumentRow> {
  const db = getDb();
  const now = nowIso();
  await db.prepare("UPDATE company_documents SET is_active = 0, updated_at = ? WHERE company_id = ? AND document_type_id = ? AND is_active = 1").run(
    now, input.companyId, input.documentTypeId
  );
  const id = cuid();
  await db.prepare(
    `INSERT INTO company_documents (id, company_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    id, input.companyId, input.documentTypeId, input.documentNumber?.trim() || null,
    input.issueDate || null, input.expiryDate || null, input.fileId || null, createdById, now, now
  );
  return (await getCompanyDocument(id))!;
}

// ---------------------------------------------------------------------------
// Export (spec §15) — company-document register. Format designed in
// Chunk 8 (no existing format was supplied).
// ---------------------------------------------------------------------------

/** Company-document CSV: one row per document, with the 30-day expiry
 *  state and days to expiry (negative = overdue). */
export const COMPANY_DOCUMENT_CSV_COLUMNS = [
  "Company",
  "Document Type",
  "Document Number",
  "Issue Date",
  "Expiry Date",
  "State",
  "Days To Expiry",
  "Active",
] as const;

export function companyDocumentCsvRow(d: CompanyDocumentRow): Record<string, unknown> {
  return {
    Company: d.company_name ?? "",
    "Document Type": d.document_type_label,
    "Document Number": d.document_number ?? "",
    "Issue Date": d.issue_date ?? "",
    "Expiry Date": d.expiry_date ?? "",
    State: d.expiry_state ?? "Normal",
    "Days To Expiry": d.days_to_expiry ?? "",
    Active: d.is_active === 1 ? "Yes" : "No",
  };
}
