import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, isValidMonth } from "@/lib/equipment";

// One vendor advance — Finance only. PATCH sets (or clears) which
// month's payable the advance offsets (appliedInMonth, "YYYY-MM" or
// null). An advance applied to a month no longer counts as a prior
// advance for any later month.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; advId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id, advId } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const advance = await getDb().prepare("SELECT * FROM vendor_advances WHERE id = ? AND vendor_id = ?").get(advId, id) as Record<string, unknown> | undefined;
  if (!advance) return error("Advance not found", 404);
  return json({ advance });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; advId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id, advId } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const advance = await getDb().prepare("SELECT * FROM vendor_advances WHERE id = ? AND vendor_id = ?").get(advId, id) as Record<string, unknown> | undefined;
  if (!advance) return error("Advance not found", 404);
  const body = await req.json().catch(() => ({}));
  const appliedInMonth = body.appliedInMonth ? String(body.appliedInMonth) : null;
  if (appliedInMonth && !isValidMonth(appliedInMonth)) return error("appliedInMonth must be YYYY-MM", 400);
  await getDb().prepare("UPDATE vendor_advances SET applied_in_month = ?, updated_at = ? WHERE id = ?").run(appliedInMonth, nowIso(), advId);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "VendorAdvance", recordId: advId,
    summary: `Advance of SAR ${advance.amount} to vendor ${vendor.name} ${appliedInMonth ? `applied to ${appliedInMonth} rent` : "no longer applied to a rent month"}`,
    oldValue: { appliedInMonth: advance.applied_in_month }, newValue: { appliedInMonth },
  });
  const updated = await getDb().prepare("SELECT * FROM vendor_advances WHERE id = ?").get(advId);
  return json({ advance: updated });
}
