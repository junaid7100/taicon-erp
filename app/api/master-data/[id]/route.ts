import { getDb, nowIso } from "@/lib/db";
import { requireAuth, requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

// Rename / deactivate / reactivate a master-data value (spec §16).
// Renaming keeps the same id, so historical transactions stay linked.
// Deactivation hides the value from new-entry dropdowns; it is never
// hard-deleted, so history is never broken.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("manageMasterData");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const old = await getDb().prepare("SELECT * FROM master_list_values WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!old) return error("Value not found", 404);
  const next: { label: string; code: string | null; is_active: number; weight: number | null; description: string | null } = {
    label: body.label !== undefined ? String(body.label).trim() : String(old.label),
    code: (body.code !== undefined ? body.code : old.code) as string | null,
    is_active: body.isActive !== undefined ? (body.isActive ? 1 : 0) : Number(old.is_active),
    weight: (body.weight !== undefined ? body.weight : old.weight) as number | null,
    description: (body.description !== undefined ? body.description : old.description) as string | null,
  };
  if (!next.label) return error("Label cannot be empty", 400);
  try {
    await getDb()
      .prepare("UPDATE master_list_values SET label=?, code=?, is_active=?, weight=?, description=?, updated_at=? WHERE id=?")
      .run(next.label, next.code, next.is_active, next.weight, next.description, nowIso(), id);
  } catch {
    return error("That label already exists in this list", 409);
  }
  const action = old.is_active === 1 && next.is_active === 0 ? "DEACTIVATE" : old.is_active === 0 && next.is_active === 1 ? "REACTIVATE" : "UPDATE";
  await writeAudit({ actor: auth.user, action, recordType: "MasterListValue", recordId: id, summary: `${action === "DEACTIVATE" ? "Deactivated" : action === "REACTIVATE" ? "Reactivated" : "Updated"} ${old.type} value "${old.label}"${next.label !== old.label ? ` → "${next.label}"` : ""}`, oldValue: old, newValue: next });
  return json({ ok: true });
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getDb().prepare("SELECT * FROM master_list_values WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("Value not found", 404);
  return json({ value: row });
}
