import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEmployee, getEmployeeDocuments, withExpiry, writeEmployeeHistory } from "@/lib/hr";

// Documents for one employee — spec §5.2–§5.3. Adding a document of a type
// the employee already holds replaces it: the old row is deactivated, never
// deleted, and a DOCUMENT_REPLACED history entry is written.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const employee = await getEmployee(id);
  if (!employee) return error("Employee not found", 404);
  return json({ documents: await getEmployeeDocuments(id) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const employee = await getEmployee(id);
  if (!employee) return error("Employee not found", 404);
  const body = await req.json().catch(() => ({}));
  if (!body.documentTypeId) return error("Document type is required", 400);
  const type = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE id = ? AND type = 'DOCUMENT_TYPE' AND is_active = 1")
    .get(body.documentTypeId) as { id: string; label: string } | undefined;
  if (!type) return error("Document type must be an active document type", 400);
  if (body.issueDate && body.expiryDate && body.issueDate > body.expiryDate)
    return error("Issue date must be before the expiry date", 400);
  const now = nowIso();
  // Replacement: deactivate the previous active document of this type.
  const previous = await getDb()
    .prepare("SELECT * FROM employee_documents WHERE employee_id = ? AND document_type_id = ? AND is_active = 1")
    .all(id, body.documentTypeId) as { id: string }[];
  for (const old of previous) {
    await getDb().prepare("UPDATE employee_documents SET is_active = 0, updated_at = ? WHERE id = ?").run(now, old.id);
  }
  const docId = cuid();
  await getDb()
    .prepare(
      `INSERT INTO employee_documents (id, employee_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
    )
    .run(docId, id, body.documentTypeId, body.documentNumber?.trim() || null, body.issueDate || null, body.expiryDate || null, body.fileId || null, now, now);
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "EmployeeDocument", recordId: docId, summary: `Added ${type.label} document for ${employee.employee_code} "${employee.full_name}"`, newValue: { documentType: type.label, documentNumber: body.documentNumber || null, expiryDate: body.expiryDate || null } });
  if (previous.length > 0) {
    await writeEmployeeHistory({ employeeId: id, eventType: "DOCUMENT_REPLACED", summary: `${type.label} document replaced (previous document deactivated, kept in history)`, actorId: auth.user.id });
  }
  const doc = await getDb().prepare("SELECT * FROM employee_documents WHERE id = ?").get(docId) as Record<string, unknown>;
  return json({ document: withExpiry({ ...doc, employee_name: employee.full_name, employee_code: employee.employee_code, document_type_label: type.label } as never) }, 201);
}
