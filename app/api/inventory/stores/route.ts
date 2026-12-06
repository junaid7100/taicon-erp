import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listStores, getStore } from "@/lib/inventory";

// Stores — spec §12: name, company, project, location.
// Reads: any signed-in role. Create / edit: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const stores = await listStores({
    companyId: q.get("companyId") || undefined,
    projectId: q.get("projectId") || undefined,
    includeInactive: q.get("includeInactive") === "1",
  });
  return json({ stores, totals: { stores: stores.length, active: stores.filter((s) => s.is_active).length } });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId || "");
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  const name = String(body.name || "").trim();
  if (!name) return error("Store name is required", 400);
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!proj) return error("Project not found in this company", 400);
  }
  const id = cuid();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO inventory_stores (id, company_id, project_id, name, location, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(id, companyId, projectId, name, String(body.location || "").trim() || null, auth.user.id, now, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryStore", recordId: id,
    summary: `Added store ${name}${projectId ? " (project store)" : " (company level)"}`,
    newValue: { name, companyId, projectId },
  });
  return json({ store: await getStore(id) }, 201);
}
