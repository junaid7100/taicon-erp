import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getStore } from "@/lib/inventory";

const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const store = await getStore(id);
  if (!store) return error("Store not found", 404);
  return json({ store });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const store = await getStore(id);
  if (!store) return error("Store not found", 404);
  const body = await req.json().catch(() => ({}));
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = String(body.name || "").trim();
    if (!name) return error("Store name is required", 400);
    sets.push("name = ?"); values.push(name); oldValues.name = store.name;
  }
  if (body.location !== undefined) {
    sets.push("location = ?"); values.push(String(body.location || "").trim() || null); oldValues.location = store.location;
  }
  if (body.projectId !== undefined) {
    const projectId = body.projectId ? String(body.projectId) : null;
    if (projectId) {
      const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, store.company_id) as { id: string } | undefined;
      if (!proj) return error("Project not found in this company", 400);
    }
    sets.push("project_id = ?"); values.push(projectId); oldValues.projectId = store.project_id;
  }
  if (body.isActive !== undefined) {
    sets.push("is_active = ?"); values.push(body.isActive ? 1 : 0); oldValues.isActive = store.is_active;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  sets.push("updated_at = ?");
  values.push(nowIso(), id);
  await getDb().prepare(`UPDATE inventory_stores SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "InventoryStore", recordId: id,
    summary: `Updated store ${store.name}`,
    oldValue: oldValues, newValue: body,
  });
  return json({ store: await getStore(id) });
}
