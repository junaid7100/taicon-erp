import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEquipment, getEquipmentDocuments, isValidDate } from "@/lib/equipment";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// Equipment compliance documents — spec §9.1 (inspection, insurance,
// Fahas, TUV, other configurable DOCUMENT_TYPE values). Expiry states
// reuse the Chunk 1 engine (lib/expiry.ts, 30-day alerts).
// GET: Admin / Finance / Chief Admin. POST: Admin / Chief Admin.
// Adding a document of a type that already has an active one replaces
// it (the old row is deactivated, never deleted — same pattern as
// employee documents, Chunk 1).
const READ_ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;
const WRITE_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const eq = await getEquipment(id);
  if (!eq) return error("Equipment not found", 404);
  return json({
    equipment: eq,
    documents: await getEquipmentDocuments(id, false),
    documentTypes: await getDb().prepare("SELECT * FROM master_list_values WHERE type='DOCUMENT_TYPE' AND is_active=1 ORDER BY sort_order, label").all(),
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const eq = await getEquipment(id);
  if (!eq) return error("Equipment not found", 404);
  const body = await req.json().catch(() => ({}));
  const documentTypeId = String(body.documentTypeId || "");
  if (!await validMasterValue(documentTypeId, "DOCUMENT_TYPE")) return error("Document type is required (an active Document types value)", 400);
  const issueDate = body.issueDate ? String(body.issueDate) : null;
  const expiryDate = body.expiryDate ? String(body.expiryDate) : null;
  if (issueDate && !isValidDate(issueDate)) return error("issueDate must be YYYY-MM-DD", 400);
  if (expiryDate && !isValidDate(expiryDate)) return error("expiryDate must be YYYY-MM-DD", 400);
  const db = getDb();
  const now = nowIso();
  const docId = cuid();
  // Replace: deactivate the active document of the same type first.
  const replaced = await db.prepare(
    "UPDATE equipment_documents SET is_active = 0, updated_at = ? WHERE equipment_id = ? AND document_type_id = ? AND is_active = 1"
  ).run(now, id, documentTypeId);
  await db.prepare(
    `INSERT INTO equipment_documents (id, equipment_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    docId, id, documentTypeId,
    String(body.documentNumber || "").trim() || null, issueDate, expiryDate,
    body.fileId ? String(body.fileId) : null, auth.user.id, now, now
  );
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "EquipmentDocument", recordId: docId,
    summary: `Added ${await masterValueLabel(documentTypeId) ?? "document"} for equipment ${eq.equipment_code}${replaced.changes > 0 ? " (replaced the previous one)" : ""}`,
    newValue: { documentTypeId, expiryDate },
  });
  return json({ documents: await getEquipmentDocuments(id) }, 201);
}
