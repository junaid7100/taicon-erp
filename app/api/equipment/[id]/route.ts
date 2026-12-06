import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEquipment, getAllocations, getEquipmentDocuments, isValidDate } from "@/lib/equipment";
import { validMasterValue } from "@/lib/finance";

// One equipment record — spec §9.1.
// GET: Admin / Finance / Chief Admin.
// PATCH: per-field-group roles (same pattern as Chunk 2's attendance
// PATCH): operational fields are Admin / Chief Admin only; commercial
// (rate) fields are Finance / Chief Admin only. A request mixing groups
// the caller's role may not touch is rejected 403, not silently dropped.
const READ_ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

const OPERATIONAL_FIELDS = [
  "typeId", "registrationNo", "capacity", "make", "model", "vendorId",
  "operatorName", "operatorContact", "operatorIqama", "operatorLicenceNo",
  "operatorLicenceExpiry", "externalRental", "ownership", "isActive",
] as const;
const FINANCIAL_FIELDS = ["rateBasis", "monthlyRate", "dailyRate", "internalMonthlyCost", "vatRate"] as const;

const OP_COLUMN: Record<string, string> = {
  typeId: "type_id", registrationNo: "registration_no", capacity: "capacity", make: "make", model: "model",
  vendorId: "vendor_id", operatorName: "operator_name", operatorContact: "operator_contact",
  operatorIqama: "operator_iqama", operatorLicenceNo: "operator_licence_no",
  operatorLicenceExpiry: "operator_licence_expiry", externalRental: "external_rental",
  ownership: "ownership", isActive: "is_active",
};
const FIN_COLUMN: Record<string, string> = {
  rateBasis: "rate_basis", monthlyRate: "monthly_rate", dailyRate: "daily_rate",
  internalMonthlyCost: "internal_monthly_cost", vatRate: "vat_rate",
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const equipment = await getEquipment(id);
  if (!equipment) return error("Equipment not found", 404);
  return json({
    equipment,
    allocations: await getAllocations(id),
    documents: await getEquipmentDocuments(id),
    types: await getDb().prepare("SELECT * FROM master_list_values WHERE type='EQUIPMENT_TYPE' AND is_active=1 ORDER BY sort_order, label").all(),
    vendors: await getDb().prepare("SELECT * FROM vendors WHERE is_active=1 ORDER BY name").all(),
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["ADMIN", "FINANCE", "CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const eq = await getEquipment(id);
  if (!eq) return error("Equipment not found", 404);
  const role = auth.user.role;
  const wantsOp = (OPERATIONAL_FIELDS as readonly string[]).some((f) => body[f] !== undefined);
  const wantsFin = (FINANCIAL_FIELDS as readonly string[]).some((f) => body[f] !== undefined);
  if (!wantsOp && !wantsFin) return error("Nothing to update", 400);
  if (wantsOp && role !== "ADMIN" && role !== "CHIEF_ADMIN") {
    return error("Operational equipment fields are changed by Admin, not Finance", 403);
  }
  if (wantsFin && role !== "FINANCE" && role !== "CHIEF_ADMIN") {
    return error("Rates and commercial fields are changed by Finance, not Admin", 403);
  }
  if (body.projectId !== undefined) return error("Project allocation is changed with a transfer (POST /api/equipment/[id]/transfer), not here", 400);
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  const push = (field: string, column: string, value: string | number | null) => {
    sets.push(`${column} = ?`);
    values.push(value);
    oldValues[field] = (eq as unknown as Record<string, unknown>)[column] ?? null;
    newValues[field] = value;
  };
  if (body.typeId !== undefined) {
    if (!await validMasterValue(String(body.typeId), "EQUIPMENT_TYPE")) return error("Unknown equipment type", 400);
    push("typeId", "type_id", String(body.typeId));
  }
  if (body.ownership !== undefined) {
    if (body.ownership !== "RENTAL" && body.ownership !== "COMPANY_OWNED") return error("ownership must be RENTAL or COMPANY_OWNED", 400);
    push("ownership", "ownership", String(body.ownership));
  }
  if (body.vendorId !== undefined) {
    const vendorId = body.vendorId ? String(body.vendorId) : null;
    const ownership = body.ownership !== undefined ? String(body.ownership) : eq.ownership;
    if (ownership === "RENTAL") {
      if (!vendorId) return error("A rental equipment needs a vendor (owner)", 400);
      const vendor = await db.prepare("SELECT id FROM vendors WHERE id = ? AND company_id = ?").get(vendorId, eq.company_id) as { id: string } | undefined;
      if (!vendor) return error("Vendor not found in this company", 400);
    } else if (vendorId) {
      return error("Company-owned equipment has no vendor — the owner is the company", 400);
    }
    push("vendorId", "vendor_id", vendorId);
  }
  for (const f of ["registrationNo", "capacity", "make", "model", "operatorName", "operatorContact", "operatorIqama", "operatorLicenceNo"] as const) {
    if (body[f] !== undefined) push(f, OP_COLUMN[f], String(body[f] || "").trim() || null);
  }
  if (body.operatorLicenceExpiry !== undefined) {
    const v = body.operatorLicenceExpiry ? String(body.operatorLicenceExpiry) : null;
    if (v && !isValidDate(v)) return error("operatorLicenceExpiry must be YYYY-MM-DD", 400);
    push("operatorLicenceExpiry", "operator_licence_expiry", v);
  }
  if (body.externalRental !== undefined) push("externalRental", "external_rental", body.externalRental ? 1 : 0);
  if (body.isActive !== undefined) push("isActive", "is_active", body.isActive ? 1 : 0);
  if (body.rateBasis !== undefined) {
    if (body.rateBasis !== "MONTHLY" && body.rateBasis !== "DAILY") return error("rateBasis must be MONTHLY or DAILY", 400);
    push("rateBasis", "rate_basis", String(body.rateBasis));
  }
  for (const f of ["monthlyRate", "dailyRate", "internalMonthlyCost", "vatRate"] as const) {
    if (body[f] !== undefined) {
      const v = body[f] === null || body[f] === "" ? null : Number(body[f]);
      if (v !== null && (!Number.isFinite(v) || v < 0)) return error(`${f} must be 0 or more`, 400);
      push(f, FIN_COLUMN[f], v);
    }
  }
  // Merged commercial rule must still hold (spec §9.1).
  const merged = { ...eq, ...Object.fromEntries(Object.entries(newValues).map(([k, v]) => [FIN_COLUMN[k] ?? OP_COLUMN[k], v])) };
  if (merged.ownership === "RENTAL" && merged.rate_basis === "MONTHLY" && !(Number(merged.monthly_rate) > 0)) {
    return error("A monthly-rented equipment needs a monthly rate more than 0", 400);
  }
  if (merged.ownership === "RENTAL" && merged.rate_basis === "DAILY" && !(Number(merged.daily_rate) > 0)) {
    return error("A daily-rented equipment needs a daily rate more than 0", 400);
  }
  if (merged.ownership === "COMPANY_OWNED" && !(Number(merged.internal_monthly_cost) > 0)) {
    return error("Company-owned equipment needs an internal monthly cost more than 0 (spec §11)", 400);
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  await db.prepare(`UPDATE equipment SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Equipment", recordId: id,
    summary: `Updated equipment ${eq.equipment_code}${eq.registration_no ? ` (${eq.registration_no})` : ""}`,
    oldValue: oldValues, newValue: newValues,
  });
  return json({ equipment: await getEquipment(id) });
}
