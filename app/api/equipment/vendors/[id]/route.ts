import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, listEquipment, listVendorDeductions, vendorAccount, isValidMonth, monthLabel } from "@/lib/equipment";

// One vendor — register detail plus the account for a month
// (spec §10.3). Admin / Finance / Chief Admin.
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const db = getDb();
  const advances = await db.prepare("SELECT * FROM vendor_advances WHERE vendor_id = ? ORDER BY advance_date DESC, created_at DESC").all(id);
  const payments = await db.prepare(
    `SELECT p.*, m.label AS payment_method_label FROM vendor_payments p
     LEFT JOIN master_list_values m ON m.id = p.payment_method_id
     WHERE p.vendor_id = ? ORDER BY p.payment_date DESC, p.created_at DESC`
  ).all(id);
  return json({
    vendor,
    month,
    monthLabel: monthLabel(month),
    account: await vendorAccount(id, month),
    equipment: await listEquipment({ vendorId: id }),
    deductions: await listVendorDeductions(id),
    advances,
    payments,
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const body = await req.json().catch(() => ({}));
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  const cols: Record<string, string> = {
    name: "name", contactPerson: "contact_person", phone: "phone",
    email: "email", address: "address", notes: "notes", isActive: "is_active",
  };
  for (const [field, col] of Object.entries(cols)) {
    if (body[field] === undefined) continue;
    const v = field === "isActive" ? (body[field] ? 1 : 0) : (String(body[field] || "").trim() || null);
    if (field === "name" && !v) return error("Vendor name is required", 400);
    sets.push(`${col} = ?`); values.push(v);
    oldValues[field] = (vendor as unknown as Record<string, unknown>)[col] ?? null;
    newValues[field] = v;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  await db.prepare(`UPDATE vendors SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Vendor", recordId: id,
    summary: `Updated vendor ${vendor.name}`,
    oldValue: oldValues, newValue: newValues,
  });
  return json({ vendor: await getVendor(id) });
}
