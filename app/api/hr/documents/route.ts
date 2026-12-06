import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";
import {
  DOCUMENT_SELECT,
  EMPLOYEE_SELECT,
  missingRequiredDocuments,
  withExpiry,
  type DocumentRow,
  type EmployeeRow,
} from "@/lib/hr";

// All employee documents — spec §5.2–§5.3. Filters: state (Normal /
// Expiring Soon / Urgent / Expires Today / Expired), employee search.
// Also returns the missing-required-documents alerts (§5.2): Working
// employees whose occupation requires a document they do not hold.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const search = q.get("search") || "";
  const state = q.get("state") || "";
  const includeInactive = q.get("includeInactive") === "1";
  let sql = `SELECT ${DOCUMENT_SELECT} WHERE 1=1`;
  const params: string[] = [];
  if (!includeInactive) { sql += " AND d.is_active = 1"; }
  if (search) { sql += " AND (e.full_name LIKE ? OR e.employee_code LIKE ?)"; params.push(`%${search}%`, `%${search}%`); }
  sql += " ORDER BY d.expiry_date";
  const rows = await getDb().prepare(sql).all(...params) as unknown as Omit<DocumentRow, "state" | "days_to_expiry">[];
  const documents = rows.map(withExpiry).filter((d) => !state || d.state === state);
  const employees = await getDb().prepare(`SELECT ${EMPLOYEE_SELECT} ORDER BY e.employee_code`).all() as unknown as EmployeeRow[];
  // FIX 2026-12-06 (real-data test): flatMap(async ...) returned an array
  // of Promises, which JSON serialised as [{},{}] — the missing-documents
  // panel showed blank rows. Await each employee's check first, then flatten.
  const missing = (await Promise.all(employees.map(async (e) =>
    (await missingRequiredDocuments(e)).map((m) => ({
      employee_id: e.id,
      employee_code: e.employee_code,
      employee_name: e.full_name,
      occupation: e.occupation_label,
      document_type: m.label,
    }))
  ))).flat();
  const counts = { total: documents.length, expired: 0, urgent: 0, expiringSoon: 0, expiresToday: 0, normal: 0 };
  for (const d of documents) {
    if (d.state === "Expired") counts.expired++;
    else if (d.state === "Urgent") counts.urgent++;
    else if (d.state === "Expiring Soon") counts.expiringSoon++;
    else if (d.state === "Expires Today") counts.expiresToday++;
    else counts.normal++;
  }
  return json({ documents, missing, counts });
}
