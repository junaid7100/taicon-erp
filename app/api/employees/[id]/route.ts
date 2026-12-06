import { getDb, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  EMPLOYEE_STATUSES,
  getEmployee,
  getEmployeeDocuments,
  missingRequiredDocuments,
  writeEmployeeHistory,
} from "@/lib/hr";

// Employee detail — spec §5.1. No hard delete: an employee leaves via a
// status change to EXIT, which writes a STATUS_CHANGE history entry.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

const EDITABLE = [
  "fullName", "arabicName", "fatherName", "dateOfBirth", "nationality",
  "companyId", "projectId", "occupationId", "status", "joiningDate",
  "iqamaNumber", "passportNumber", "borderNumber", "visaNumber",
  "insuranceNumber", "bankName", "accountNumber", "iban",
  "saudiContact", "homeContact", "email",
] as const;

const COLUMN: Record<string, string> = {
  fullName: "full_name", arabicName: "arabic_name", fatherName: "father_name",
  dateOfBirth: "date_of_birth", nationality: "nationality", companyId: "company_id",
  projectId: "project_id", occupationId: "occupation_id", status: "status",
  joiningDate: "joining_date", iqamaNumber: "iqama_number",
  passportNumber: "passport_number", borderNumber: "border_number",
  visaNumber: "visa_number", insuranceNumber: "insurance_number",
  bankName: "bank_name", accountNumber: "account_number", iban: "iban",
  saudiContact: "saudi_contact", homeContact: "home_contact", email: "email",
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const employee = await getEmployee(id);
  if (!employee) return error("Employee not found", 404);
  const documents = await getEmployeeDocuments(id);
  const history = await getDb()
    .prepare("SELECT * FROM employee_history WHERE employee_id = ? ORDER BY created_at DESC")
    .all(id) as Record<string, unknown>[];
  return json({ employee: { ...employee, missing: (await missingRequiredDocuments(employee)).map((m) => m.label) }, documents, history });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const before = await getEmployee(id);
  if (!before) return error("Employee not found", 404);
  const body = await req.json().catch(() => ({}));
  const changes: Record<string, unknown> = {};
  for (const key of EDITABLE) {
    if (body[key] === undefined) continue;
    const value = typeof body[key] === "string" ? body[key].trim() || null : body[key];
    if (String(before[COLUMN[key] as keyof typeof before] ?? "") !== String(value ?? "")) changes[key] = value;
  }
  if (Object.keys(changes).length === 0) return json({ employee: before });
  if (changes.status && !EMPLOYEE_STATUSES.includes(changes.status as (typeof EMPLOYEE_STATUSES)[number])) return error("Unknown status", 400);
  if (changes.occupationId) {
    const occ = await getDb().prepare("SELECT id FROM master_list_values WHERE id = ? AND type = 'OCCUPATION' AND is_active = 1").get(changes.occupationId as string) as { id: string } | undefined;
    if (!occ) return error("Occupation must be an active occupation", 400);
  }
  const companyId = (changes.companyId as string) || before.company_id;
  const projectId = changes.projectId !== undefined ? (changes.projectId as string | null) : before.project_id;
  if (changes.companyId) {
    const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
    if (!company) return error("Company not found", 400);
  }
  if (projectId) {
    const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!project) return error("Project must belong to the employee's company", 400);
  }
  const sets = Object.keys(changes).map((k) => `${COLUMN[k]} = ?`).join(", ");
  await getDb()
    .prepare(`UPDATE employees SET ${sets}, updated_at = ? WHERE id = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), nowIso(), id);
  const after = (await getEmployee(id))!;
  await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "Employee", recordId: id, summary: `Updated employee ${before.employee_code} "${before.full_name}"`, oldValue: before, newValue: changes });
  if (changes.status) {
    await writeEmployeeHistory({ employeeId: id, eventType: "STATUS_CHANGE", summary: `Status changed ${before.status} → ${changes.status}`, oldValue: before.status, newValue: changes.status, actorId: auth.user.id });
  }
  // NB: check key presence, not truthiness — a transfer back to company
  // level sets projectId to null, which is falsy but is still a transfer.
  if ("companyId" in changes || "projectId" in changes) {
    await writeEmployeeHistory({ employeeId: id, eventType: "TRANSFER", summary: `Placement changed to ${after.company_name}${after.project_name ? ` / ${after.project_name}` : " (company level)"} — record kept, allocation history only`, oldValue: { company: before.company_name, project: before.project_name }, newValue: { company: after.company_name, project: after.project_name }, actorId: auth.user.id });
  }
  if (Object.keys(changes).some((k) => k !== "status" && k !== "companyId" && k !== "projectId")) {
    await writeEmployeeHistory({ employeeId: id, eventType: "EDIT", summary: `Record edited (${Object.keys(changes).join(", ")})`, oldValue: before, newValue: changes, actorId: auth.user.id });
  }
  return json({ employee: after });
}
