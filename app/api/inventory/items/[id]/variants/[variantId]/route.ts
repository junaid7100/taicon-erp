import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getItem, getVariant } from "@/lib/inventory";

// One variant — Admin / Chief Admin only. Renaming keeps the same id
// (old transactions stay linked); deactivation hides the variant from
// new transactions but never deletes it (spec §16 pattern).
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; variantId: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id, variantId } = await params;
  const item = await getItem(id);
  if (!item) return error("Item not found", 404);
  const variant = await getVariant(variantId);
  if (!variant || variant.item_id !== id) return error("Variant not found", 404);
  const body = await req.json().catch(() => ({}));
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  if (body.label !== undefined) {
    const label = String(body.label || "").trim();
    if (!label) return error("Variant label is required", 400);
    const clash = await getDb()
      .prepare("SELECT id FROM item_variants WHERE item_id = ? AND label = ? AND id != ?")
      .get(id, label, variantId) as { id: string } | undefined;
    if (clash) return error(`Variant "${label}" already exists for ${item.name}`, 400);
    sets.push("label = ?"); values.push(label); oldValues.label = variant.label;
  }
  if (body.isActive !== undefined) {
    sets.push("is_active = ?"); values.push(body.isActive ? 1 : 0); oldValues.isActive = variant.is_active;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  sets.push("updated_at = ?");
  values.push(nowIso(), variantId);
  await getDb().prepare(`UPDATE item_variants SET ${sets.join(", ")} WHERE id = ?`).run(...values);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "ItemVariant", recordId: variantId,
    summary: `Updated variant "${variant.label}" of item ${item.name}`,
    oldValue: oldValues, newValue: body,
  });
  return json({ variant: await getVariant(variantId) });
}
