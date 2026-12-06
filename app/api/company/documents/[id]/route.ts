import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getCompanyDocument, validateCompanyDocumentInput, type CompanyDocumentInput } from "@/lib/company-documents";

// One company document: detail, edit (number / dates / file /
// deactivate-reactivate) and replacement is handled on POST (adding a
// document of the same type deactivates the old one).
const READ_ROLES = ["ADMIN", "CHIEF_ADMIN", "FINANCE"] as const;
const WRITE_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const doc = await getCompanyDocument(id);
  if (!doc) return error("Company document not found", 404);
  const attachments = await getDb()
    .prepare("SELECT id, original_name, mime_type, size_bytes, created_at FROM file_assets WHERE owner_type = 'CompanyDocument' AND owner_id = ? ORDER BY created_at DESC")
    .all(id) as Record<string, unknown>[];
  return json({ document: doc, attachments });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const before = await getCompanyDocument(id);
  if (!before) return error("Company document not found", 404);
  const body = await req.json().catch(() => ({}));
  const merged: CompanyDocumentInput = {
    companyId: before.company_id,
    documentTypeId: before.document_type_id,
    documentNumber: body.documentNumber !== undefined ? (body.documentNumber ? String(body.documentNumber) : null) : before.document_number,
    issueDate: body.issueDate !== undefined ? (body.issueDate ? String(body.issueDate) : null) : before.issue_date,
    expiryDate: body.expiryDate !== undefined ? (body.expiryDate ? String(body.expiryDate) : null) : before.expiry_date,
    fileId: body.fileId !== undefined ? (body.fileId ? String(body.fileId) : null) : before.file_id,
  };
  const invalid = await validateCompanyDocumentInput(merged);
  if (invalid) return error(invalid, 400);
  const isActive = body.isActive !== undefined ? (body.isActive ? 1 : 0) : before.is_active;
  await getDb()
    .prepare("UPDATE company_documents SET document_number = ?, issue_date = ?, expiry_date = ?, file_id = ?, is_active = ?, updated_at = ? WHERE id = ?")
    .run(
      merged.documentNumber?.trim() || null, merged.issueDate || null, merged.expiryDate || null,
      merged.fileId || null, isActive, nowIso(), id
    );
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "CompanyDocument", recordId: id,
    summary: `Updated ${before.document_type_label} document for ${before.company_name}`,
    oldValue: { documentNumber: before.document_number, issueDate: before.issue_date, expiryDate: before.expiry_date, isActive: before.is_active },
    newValue: { documentNumber: merged.documentNumber, issueDate: merged.issueDate, expiryDate: merged.expiryDate, isActive },
  });
  return json({ document: await getCompanyDocument(id) });
}
