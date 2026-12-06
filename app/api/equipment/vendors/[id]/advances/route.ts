import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, isValidDate } from "@/lib/equipment";

// Vendor advances — spec §10.3 ("prior advances"). Finance only.
// An advance offsets a later rent payment: "prior advances" for a month
// are advances dated on or before that month-end that have not been
// applied to an earlier month's payable (see lib/equipment.ts
// vendorAccount). Which month consumes an advance is set with PATCH
// {appliedInMonth} — or automatically when a payment for that month is
// recorded (see the payments route).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const advances = await getDb().prepare("SELECT * FROM vendor_advances WHERE vendor_id = ? ORDER BY advance_date DESC, created_at DESC").all(id);
  return json({ vendor, advances });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const body = await req.json().catch(() => ({}));
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const advId = cuid();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO vendor_advances (id, vendor_id, advance_date, amount, reason, reference, applied_in_month, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`
    )
    .run(
      advId, id, date, amount,
      body.reason ? String(body.reason).trim() : null,
      body.reference ? String(body.reference).trim() : null,
      auth.user.id, now, now
    );
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "VendorAdvance", recordId: advId,
    summary: `Recorded advance of SAR ${amount} to vendor ${vendor.name}${body.reference ? ` (${body.reference})` : ""}`,
    newValue: { amount, date },
  });
  const advance = await getDb().prepare("SELECT * FROM vendor_advances WHERE id = ?").get(advId);
  return json({ advance }, 201);
}
