import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

function rowToCompany(r: Record<string, unknown>) {
  return { id: r.id, name: r.name, legalName: r.legal_name, status: r.status, bankInfo: r.bank_info, taxInfo: r.tax_info, registrationInfo: r.registration_info, createdAt: r.created_at, updatedAt: r.updated_at };
}

export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const rows = await getDb().prepare("SELECT * FROM companies ORDER BY name").all() as Record<string, unknown>[];
  return json({ companies: rows.map(rowToCompany) });
}

export async function POST(req: Request) {
  const auth = await requirePerm("manageCompanies");
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  if (!body.name) return error("Company name is required", 400);
  const id = cuid();
  const now = nowIso();
  try {
    await getDb()
      .prepare("INSERT INTO companies (id, name, legal_name, status, bank_info, tax_info, registration_info, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, body.name, body.legalName ?? null, body.status ?? "ACTIVE", body.bankInfo ?? null, body.taxInfo ?? null, body.registrationInfo ?? null, now, now);
  } catch {
    return error("A company with that name already exists", 409);
  }
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "Company", recordId: id, summary: `Created company ${body.name}`, newValue: body });
  return json({ company: { id, name: body.name } }, 201);
}
