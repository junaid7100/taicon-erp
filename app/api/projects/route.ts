import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const companyId = new URL(req.url).searchParams.get("companyId");
  const rows = (
    companyId
      ? await getDb().prepare("SELECT * FROM projects WHERE company_id = ? ORDER BY name").all(companyId)
      : await getDb().prepare("SELECT * FROM projects ORDER BY name").all()
  ) as Record<string, unknown>[];
  return json({ projects: rows });
}

export async function POST(req: Request) {
  const auth = await requirePerm("manageCompanies");
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  if (!body.companyId || !body.name || !body.code) return error("Company, project name and code are required", 400);
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(body.companyId);
  if (!company) return error("Company not found", 404);
  const id = cuid();
  const now = nowIso();
  try {
    await getDb()
      .prepare("INSERT INTO projects (id, company_id, name, code, location, start_date, scope, main_contractor, contract_no, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, body.companyId, body.name, body.code, body.location ?? null, body.startDate ?? null, body.scope ?? null, body.mainContractor ?? null, body.contractNo ?? null, body.status ?? "ACTIVE", now, now);
  } catch {
    return error("A project with that code already exists", 409);
  }
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "Project", recordId: id, summary: `Created project ${body.name} (${body.code})`, newValue: body });
  return json({ project: { id } }, 201);
}
