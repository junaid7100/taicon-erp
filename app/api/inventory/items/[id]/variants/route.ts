import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getItem, listVariants } from "@/lib/inventory";

// Item variants — spec §1/§12: sizes or colours, one at a time, never
// fixed size columns. A variant label is unique per item.
// Reads: any signed-in role. Create: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const item = await getItem(id);
  if (!item) return error("Item not found", 404);
  return json({ item, variants: await listVariants(id, true) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const item = await getItem(id);
  if (!item) return error("Item not found", 404);
  const body = await req.json().catch(() => ({}));
  const label = String(body.label || "").trim();
  if (!label) return error("Variant label is required (e.g. Size 43, Red)", 400);
  const existing = await getDb()
    .prepare("SELECT id FROM item_variants WHERE item_id = ? AND label = ?")
    .get(id, label) as { id: string } | undefined;
  if (existing) return error(`Variant "${label}" already exists for ${item.name}`, 400);
  const variantId = cuid();
  const now = nowIso();
  await getDb()
    .prepare("INSERT INTO item_variants (id, item_id, label, is_active, created_by_id, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)")
    .run(variantId, id, label, auth.user.id, now, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "ItemVariant", recordId: variantId,
    summary: `Added variant "${label}" to item ${item.name}`,
    newValue: { itemId: id, label },
  });
  return json({ variant: { id: variantId, item_id: id, label, is_active: 1 } }, 201);
}
