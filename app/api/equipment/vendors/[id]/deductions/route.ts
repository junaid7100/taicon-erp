import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, getVendorDeduction, listVendorDeductions, isValidDate } from "@/lib/equipment";

// Repair / vendor deductions — spec §10.3. Finance only (spec §3:
// equipment/vendor financials). Lifecycle: RECORDED → PENDING →
// PARTIALLY_APPLIED → APPLIED, or CANCELLED (with reason + audit).
// Applying money is POST .../[dedId]/apply.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  return json({ vendor, deductions: await listVendorDeductions(id) });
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
  const equipmentId = body.equipmentId ? String(body.equipmentId) : null;
  if (equipmentId) {
    const eq = await getDb().prepare("SELECT id FROM equipment WHERE id = ? AND vendor_id = ?").get(equipmentId, id) as { id: string } | undefined;
    if (!eq) return error("Equipment not found for this vendor", 400);
  }
  const dedId = cuid();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO vendor_deductions (id, vendor_id, equipment_id, deduction_date, amount, applied_amount, reason, reference, status, cancel_reason, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'RECORDED', NULL, ?, ?, ?)`
    )
    .run(
      dedId, id, equipmentId, date, amount,
      body.reason ? String(body.reason).trim() : null,
      body.reference ? String(body.reference).trim() : null,
      auth.user.id, now, now
    );
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "VendorDeduction", recordId: dedId,
    summary: `Recorded repair deduction of SAR ${amount} against vendor ${vendor.name}${body.reference ? ` (${body.reference})` : ""}`,
    newValue: { amount, date, reason: body.reason ?? null },
  });
  return json({ deduction: await getVendorDeduction(dedId) }, 201);
}
