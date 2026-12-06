import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getItem, listVariants, validMasterValue } from "@/lib/inventory";

const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const item = await getItem(id);
  if (!item) return error("Item not found", 404);
  return json({ item: { ...item, variants: await listVariants(id, true) } });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const item = await getItem(id);
  if (!item) return error("Item not found", 404);
  const body = await req.json().catch(() => ({}));
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  if (body.name !== undefined) {
    const name = String(body.name || "").trim();
    if (!name) return error("Item name is required", 400);
    sets.push("name = ?"); values.push(name); oldValues.name = item.name;
  }
  if (body.categoryId !== undefined) {
    if (!await validMasterValue(String(body.categoryId), "INVENTORY_CATEGORY")) return error("Category must be an active inventory category", 400);
    sets.push("category_id = ?"); values.push(String(body.categoryId)); oldValues.categoryId = item.category_id;
  }
  if (body.unitId !== undefined) {
    if (!await validMasterValue(String(body.unitId), "UNIT")) return error("Unit must be an active unit", 400);
    sets.push("unit_id = ?"); values.push(String(body.unitId)); oldValues.unitId = item.unit_id;
  }
  if (body.description !== undefined) {
    sets.push("description = ?"); values.push(String(body.description || "").trim() || null); oldValues.description = item.description;
  }
  if (body.minStock !== undefined) {
    const minStock = Number(body.minStock);
    if (!Number.isFinite(minStock) || minStock < 0) return error("minStock must be 0 or more", 400);
    sets.push("min_stock = ?"); values.push(minStock); oldValues.minStock = item.min_stock;
  }
  if (body.reissueIntervalDays !== undefined) {
    const days = body.reissueIntervalDays === null || body.reissueIntervalDays === "" ? null : Number(body.reissueIntervalDays);
    if (days !== null && (!Number.isFinite(days) || days <= 0)) return error("reissueIntervalDays must be more than 0 days, or empty for no interval", 400);
    sets.push("reissue_interval_days = ?"); values.push(days); oldValues.reissueIntervalDays = item.reissue_interval_days;
  }
  if (body.isActive !== undefined) {
    sets.push("is_active = ?"); values.push(body.isActive ? 1 : 0); oldValues.isActive = item.is_active;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  sets.push("updated_at = ?");
  values.push(nowIso(), id);
  await getDb().prepare(`UPDATE inventory_items SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "InventoryItem", recordId: id,
    summary: `Updated inventory item ${item.name}`,
    oldValue: oldValues, newValue: body,
  });
  return json({ item: { ...await getItem(id), variants: await listVariants(id, true) } });
}
