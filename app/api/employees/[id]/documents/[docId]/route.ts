import { getDb, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getDocument } from "@/lib/hr";

// Update one employee document (number / dates) or deactivate it.
// Deactivation never deletes the row — the document stays in history.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; docId: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id, docId } = await params;
  const before = await getDocument(docId);
  if (!before || before.employee_id !== id) return error("Document not found", 404);
  const body = await req.json().catch(() => ({}));
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (body.documentNumber !== undefined) { sets.push("document_number = ?"); values.push(String(body.documentNumber).trim() || null); }
  if (body.issueDate !== undefined) { sets.push("issue_date = ?"); values.push(body.issueDate || null); }
  if (body.expiryDate !== undefined) { sets.push("expiry_date = ?"); values.push(body.expiryDate || null); }
  if (body.fileId !== undefined) { sets.push("file_id = ?"); values.push(body.fileId || null); }
  if (body.isActive !== undefined) { sets.push("is_active = ?"); values.push(body.isActive ? 1 : 0); }
  if (sets.length === 0) return json({ document: before });
  const issue = body.issueDate !== undefined ? body.issueDate : before.issue_date;
  const expiry = body.expiryDate !== undefined ? body.expiryDate : before.expiry_date;
  if (issue && expiry && issue > expiry) return error("Issue date must be before the expiry date", 400);
  await getDb().prepare(`UPDATE employee_documents SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), docId);
  await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "EmployeeDocument", recordId: docId, summary: `Updated ${before.document_type_label} document for ${before.employee_code}`, oldValue: before, newValue: body });
  return json({ document: await getDocument(docId) });
}
