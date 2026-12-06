import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  EMPLOYEE_SELECT,
  EMPLOYEE_STATUSES,
  getEmployee,
  missingRequiredDocuments,
  nextEmployeeCode,
  writeEmployeeHistory,
  type EmployeeRow,
} from "@/lib/hr";

// Employees register — spec §5.1. Readable by any signed-in role (registers
// are read by every role that needs them); writes are HR + Chief Admin only.
// Base salary is NOT here — it is set by Finance (Chunk 2).
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

async function validMasterValue(id: string, type: string): Promise<boolean> {
  const row = await getDb()
    .prepare("SELECT id FROM master_list_values WHERE id = ? AND type = ? AND is_active = 1")
    .get(id, type) as { id: string } | undefined;
  return !!row;
}

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const search = q.get("search") || "";
  const status = q.get("status") || "";
  const occupationId = q.get("occupationId") || "";
  const companyId = q.get("companyId") || "";
  let sql = `SELECT ${EMPLOYEE_SELECT} WHERE 1=1`;
  const params: string[] = [];
  if (search) { sql += " AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR e.iqama_number LIKE ? OR e.passport_number LIKE ?)"; params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`); }
  if (status) { sql += " AND e.status = ?"; params.push(status); }
  if (occupationId) { sql += " AND e.occupation_id = ?"; params.push(occupationId); }
  if (companyId) { sql += " AND e.company_id = ?"; params.push(companyId); }
  sql += " ORDER BY e.employee_code";
  const rows = await getDb().prepare(sql).all(...params) as unknown as EmployeeRow[];
  const employees = await Promise.all(rows.map(async (e) => ({ ...e, missing: (await missingRequiredDocuments(e)).map((m) => m.label) })));
  return json({ employees, statuses: EMPLOYEE_STATUSES });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const fullName = String(body.fullName || "").trim();
  if (!fullName) return error("Full name is required", 400);
  if (!body.occupationId || !await validMasterValue(body.occupationId, "OCCUPATION"))
    return error("Occupation is required and must be an active occupation", 400);
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(body.companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  if (body.projectId) {
    const project = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(body.projectId, body.companyId) as { id: string } | undefined;
    if (!project) return error("Project must belong to the selected company", 400);
  }
  const status = body.status || "WORKING";
  if (!EMPLOYEE_STATUSES.includes(status)) return error("Unknown status", 400);
  const id = cuid();
  const code = await nextEmployeeCode();
  const now = nowIso();
  const fields = {
    id, employee_code: code, full_name: fullName,
    arabic_name: body.arabicName?.trim() || null,
    father_name: body.fatherName?.trim() || null,
    date_of_birth: body.dateOfBirth || null,
    nationality: body.nationality?.trim() || null,
    company_id: body.companyId, project_id: body.projectId || null,
    occupation_id: body.occupationId, status,
    joining_date: body.joiningDate || null,
    iqama_number: body.iqamaNumber?.trim() || null,
    passport_number: body.passportNumber?.trim() || null,
    border_number: body.borderNumber?.trim() || null,
    visa_number: body.visaNumber?.trim() || null,
    insurance_number: body.insuranceNumber?.trim() || null,
    bank_name: body.bankName?.trim() || null,
    account_number: body.accountNumber?.trim() || null,
    iban: body.iban?.trim() || null,
    saudi_contact: body.saudiContact?.trim() || null,
    home_contact: body.homeContact?.trim() || null,
    email: body.email?.trim() || null,
    photo_file_id: null,
  };
  const cols = Object.keys(fields).join(", ");
  const placeholders = Object.keys(fields).map(() => "?").join(", ");
  await getDb()
    .prepare(`INSERT INTO employees (${cols}, created_at, updated_at) VALUES (${placeholders}, ?, ?)`)
    .run(...Object.values(fields), now, now);
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "Employee", recordId: id, summary: `Added employee ${code} "${fullName}"`, newValue: { employeeCode: code, fullName, status } });
  await writeEmployeeHistory({ employeeId: id, eventType: "CREATED", summary: `Employee record created (${code})`, actorId: auth.user.id });
  return json({ employee: await getEmployee(id) }, 201);
}
