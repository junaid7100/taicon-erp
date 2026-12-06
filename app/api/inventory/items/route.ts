import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listItems, getItem, listVariants, validMasterValue } from "@/lib/inventory";

// Inventory items — spec §12. An item is the master record; the stockable
// unit is an item + one variant (sizes or colours, one at a time).
// Reads: any signed-in role (HR and Finance read the registers, spec §3).
// Create / edit: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

function activeValues(type: string) {
  return getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = ? AND is_active = 1 ORDER BY sort_order, label")
    .all(type) as { id: string; label: string }[];
}

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const items = listItems({
    companyId: q.get("companyId") || undefined,
    categoryId: q.get("categoryId") || undefined,
    includeInactive: q.get("includeInactive") === "1",
  });
  const withVariants = items.map((it) => ({ ...it, variants: listVariants(it.id, true) }));
  return json({
    items: withVariants,
    totals: { items: items.length, active: items.filter((i) => i.is_active).length },
    categories: activeValues("INVENTORY_CATEGORY"),
    units: activeValues("UNIT"),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId || "");
  const company = getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  const name = String(body.name || "").trim();
  if (!name) return error("Item name is required", 400);
  const categoryId = String(body.categoryId || "");
  if (!validMasterValue(categoryId, "INVENTORY_CATEGORY")) return error("Category must be an active inventory category", 400);
  const unitId = String(body.unitId || "");
  if (!validMasterValue(unitId, "UNIT")) return error("Unit must be an active unit", 400);
  const minStock = Number(body.minStock ?? 0);
  if (!Number.isFinite(minStock) || minStock < 0) return error("minStock must be 0 or more", 400);
  const reissueIntervalDays =
    body.reissueIntervalDays === undefined || body.reissueIntervalDays === null || body.reissueIntervalDays === ""
      ? null
      : Number(body.reissueIntervalDays);
  if (reissueIntervalDays !== null && (!Number.isFinite(reissueIntervalDays) || reissueIntervalDays <= 0)) {
    return error("reissueIntervalDays must be more than 0 days, or empty for no interval", 400);
  }
  const id = cuid();
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO inventory_items (id, company_id, name, category_id, unit_id, description, min_stock,
         reissue_interval_days, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      id, companyId, name, categoryId, unitId,
      String(body.description || "").trim() || null, minStock, reissueIntervalDays,
      auth.user.id, now, now
    );
  // Variants may be supplied with the item (one at a time, spec §1).
  const variants: string[] = Array.isArray(body.variants) ? body.variants.map((v: unknown) => String(v || "").trim()).filter(Boolean) : [];
  for (const label of [...new Set(variants)]) {
    getDb()
      .prepare("INSERT OR IGNORE INTO item_variants (id, item_id, label, is_active, created_by_id, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)")
      .run(cuid(), id, label, auth.user.id, now, now);
  }
  writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryItem", recordId: id,
    summary: `Added inventory item ${name}${reissueIntervalDays ? ` (re-issue interval ${reissueIntervalDays} days)` : ""}`,
    newValue: { name, categoryId, unitId, minStock, reissueIntervalDays, variants },
  });
  return json({ item: { ...getItem(id), variants: listVariants(id, true) } }, 201);
}
