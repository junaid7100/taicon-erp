import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listAdjustments, getAdjustment, validateAdjustmentInput, insertAdjustment,
  listStores, listItems, listVariants, type AdjustmentInput,
} from "@/lib/inventory";

// Adjustments — spec §12 / live UI: API-only. The page lists adjustments
// and explains they are recorded through the API with a mandatory reason
// and a full audit entry; there is no create button in the UI.
// Admin / Chief Admin only (reads and writes).
const ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const adjustments = await listAdjustments({
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
    itemId: q.get("itemId") || undefined,
    month: q.get("month") || undefined,
  });
  const items = await Promise.all((await listItems({ includeInactive: true })).map(async (it) => ({ ...it, variants: await listVariants(it.id, true) })));
  return json({
    adjustments,
    totals: { adjustments: adjustments.length, quantity: adjustments.reduce((s, a) => s + a.quantity, 0) },
    stores: await listStores({ includeInactive: true }),
    items,
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input: AdjustmentInput = {
    storeId: String(body.storeId || ""),
    itemId: String(body.itemId || ""),
    variantId: body.variantId ? String(body.variantId) : null,
    adjustmentDate: String(body.adjustmentDate || body.date || ""),
    quantity: Number(body.quantity),
    reason: body.reason ? String(body.reason) : "",
  };
  const err = await validateAdjustmentInput(input);
  if (err) return error(err, 400);
  const adjustment = await insertAdjustment(input, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryAdjustment", recordId: adjustment.id,
    summary: `Adjusted stock of ${adjustment.item_name}${adjustment.variant_label ? ` (${adjustment.variant_label})` : ""} at ${adjustment.store_name} by ${adjustment.quantity > 0 ? "+" : ""}${adjustment.quantity} — reason: ${adjustment.reason}`,
    newValue: { quantity: adjustment.quantity, reason: adjustment.reason },
  });
  return json({ adjustment }, 201);
}
