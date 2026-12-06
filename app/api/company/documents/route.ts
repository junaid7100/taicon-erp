import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listCompanyDocuments, insertCompanyDocument, validateCompanyDocumentInput,
  COMPANY_DOCUMENT_TYPES,
} from "@/lib/company-documents";
import { masterValueLabel } from "@/lib/finance";

// Company documents register (spec §4, deferred from Chunk 1 — no live
// page existed for it). Admin owns it; Chief Admin has full access;
// Finance reads (spec §3). Document types reuse the shared
// DOCUMENT_TYPE master list (CR, Zakat, GOSI, Saudization, Chamber,
// Tax, National Address, Bank, VAT + configurable future types).
const READ_ROLES = ["ADMIN", "CHIEF_ADMIN", "FINANCE"] as const;
const WRITE_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const state = q.get("state") as "Normal" | "Expiring Soon" | "Urgent" | "Expires Today" | "Expired" | null;
  const validStates = ["Normal", "Expiring Soon", "Urgent", "Expires Today", "Expired"];
  if (state && !validStates.includes(state)) return error("Unknown expiry state", 400);
  const { documents, counts } = await listCompanyDocuments({
    companyId: q.get("companyId") || undefined,
    state: state || undefined,
    includeInactive: q.get("includeInactive") === "1",
  });
  const db = getDb();
  const companies = ((await db.prepare("SELECT id, name FROM companies ORDER BY name").all()) as { id: string; name: string }[]).map((c) => ({ id: c.id, name: c.name }));
  const documentTypes = (await db.prepare("SELECT id, label AS name FROM master_list_values WHERE type = 'DOCUMENT_TYPE' AND is_active = 1 ORDER BY label").all() as { id: string; name: string }[]);
  return json({
    documents,
    counts,
    companies,
    documentTypes,
    specTypes: [...COMPANY_DOCUMENT_TYPES],
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = {
    companyId: String(body.companyId || ""),
    documentTypeId: String(body.documentTypeId || ""),
    documentNumber: body.documentNumber ? String(body.documentNumber) : null,
    issueDate: body.issueDate ? String(body.issueDate) : null,
    expiryDate: body.expiryDate ? String(body.expiryDate) : null,
    fileId: body.fileId ? String(body.fileId) : null,
  };
  const invalid = await validateCompanyDocumentInput(input);
  if (invalid) return error(invalid, 400);
  const doc = await insertCompanyDocument(input, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "CompanyDocument", recordId: doc.id,
    summary: `Added ${doc.document_type_label} document for ${doc.company_name}${doc.document_number ? ` (${doc.document_number})` : ""}${doc.expiry_date ? `, expiring ${doc.expiry_date}` : ""}`,
    newValue: { documentTypeId: input.documentTypeId, documentNumber: input.documentNumber, expiryDate: input.expiryDate },
  });
  return json({ document: doc }, 201);
}
