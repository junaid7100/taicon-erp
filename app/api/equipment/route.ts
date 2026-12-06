import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listEquipment, getEquipment, nextEquipmentCode, getAllocations, getEquipmentDocuments,
  isValidDate,
} from "@/lib/equipment";
import { validMasterValue } from "@/lib/finance";

// Equipment register — spec §9.1. Admin owns the equipment master;
// Finance owns the commercial (rate) fields. HR has no equipment access.
// Reads: Admin / Finance / Chief Admin. Create: Admin / Chief Admin.
const READ_ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;
const WRITE_ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const equipment = await listEquipment({
    companyId: q.get("companyId") || undefined,
    projectId: q.get("projectId") || undefined,
    vendorId: q.get("vendorId") || undefined,
    ownership: q.get("ownership") || undefined,
  });
  const totals = {
    equipment: equipment.length,
    rented: equipment.filter((e) => e.ownership === "RENTAL").length,
    owned: equipment.filter((e) => e.ownership === "COMPANY_OWNED").length,
  };
  const types = await getDb().prepare("SELECT * FROM master_list_values WHERE type='EQUIPMENT_TYPE' AND is_active=1 ORDER BY sort_order, label").all();
  const vendors = await getDb().prepare("SELECT * FROM vendors WHERE is_active=1 ORDER BY name").all();
  return json({ equipment, totals, types, vendors });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId || "");
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  const typeId = String(body.typeId || "");
  if (!await validMasterValue(typeId, "EQUIPMENT_TYPE")) return error("Equipment type is required (an active Equipment types value)", 400);
  const ownership = String(body.ownership || "");
  if (ownership !== "RENTAL" && ownership !== "COMPANY_OWNED") return error("ownership must be RENTAL or COMPANY_OWNED", 400);
  const vendorId = body.vendorId ? String(body.vendorId) : null;
  if (ownership === "RENTAL") {
    if (!vendorId) return error("A rental equipment needs a vendor (owner)", 400);
    const vendor = await getDb().prepare("SELECT id FROM vendors WHERE id = ? AND company_id = ?").get(vendorId, companyId) as { id: string } | undefined;
    if (!vendor) return error("Vendor not found in this company", 400);
  } else if (vendorId) {
    return error("Company-owned equipment has no vendor — the owner is the company", 400);
  }
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!proj) return error("Project not found in this company", 400);
  }
  const rateBasis = String(body.rateBasis || "MONTHLY");
  if (rateBasis !== "MONTHLY" && rateBasis !== "DAILY") return error("rateBasis must be MONTHLY or DAILY", 400);
  const monthlyRate = body.monthlyRate === undefined || body.monthlyRate === null || body.monthlyRate === "" ? null : Number(body.monthlyRate);
  const dailyRate = body.dailyRate === undefined || body.dailyRate === null || body.dailyRate === "" ? null : Number(body.dailyRate);
  const internalMonthlyCost = body.internalMonthlyCost === undefined || body.internalMonthlyCost === null || body.internalMonthlyCost === "" ? null : Number(body.internalMonthlyCost);
  const vatRate = body.vatRate === undefined || body.vatRate === null || body.vatRate === "" ? null : Number(body.vatRate);
  if (ownership === "RENTAL") {
    if (rateBasis === "MONTHLY" && (!Number.isFinite(monthlyRate) || (monthlyRate as number) <= 0)) return error("A monthly-rented equipment needs a monthly rate more than 0", 400);
    if (rateBasis === "DAILY" && (!Number.isFinite(dailyRate) || (dailyRate as number) <= 0)) return error("A daily-rented equipment needs a daily rate more than 0", 400);
  } else {
    if (!Number.isFinite(internalMonthlyCost) || (internalMonthlyCost as number) <= 0) return error("Company-owned equipment needs an internal monthly cost more than 0 (spec §11)", 400);
  }
  if (vatRate !== null && (!Number.isFinite(vatRate) || vatRate < 0)) return error("VAT rate must be 0 or more", 400);
  const licenceExpiry = body.operatorLicenceExpiry ? String(body.operatorLicenceExpiry) : null;
  if (licenceExpiry && !isValidDate(licenceExpiry)) return error("operatorLicenceExpiry must be YYYY-MM-DD", 400);
  const id = cuid();
  const code = await nextEquipmentCode();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO equipment (id, equipment_code, company_id, project_id, vendor_id, ownership, type_id,
         registration_no, capacity, make, model, operator_name, operator_contact, operator_iqama,
         operator_licence_no, operator_licence_expiry, rate_basis, monthly_rate, daily_rate,
         internal_monthly_cost, vat_rate, external_rental, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?)`
    )
    .run(
      id, code, companyId, projectId, vendorId, ownership, typeId,
      String(body.registrationNo || "").trim() || null, String(body.capacity || "").trim() || null,
      String(body.make || "").trim() || null, String(body.model || "").trim() || null,
      String(body.operatorName || "").trim() || null, String(body.operatorContact || "").trim() || null,
      String(body.operatorIqama || "").trim() || null, String(body.operatorLicenceNo || "").trim() || null,
      licenceExpiry, rateBasis, monthlyRate, dailyRate, internalMonthlyCost,
      vatRate ?? (ownership === "RENTAL" ? 15 : null), auth.user.id, now, now
    );
  // Opening allocation row (company level or the chosen project).
  await getDb()
    .prepare(
      `INSERT INTO equipment_allocations (id, equipment_id, project_id, allocated_from, allocated_to, notes, created_by_id, created_at)
       VALUES (?, ?, ?, ?, NULL, 'Registered', ?, ?)`
    )
    .run(cuid(), id, projectId, body.allocatedFrom && isValidDate(String(body.allocatedFrom)) ? String(body.allocatedFrom) : now.slice(0, 10), auth.user.id, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Equipment", recordId: id,
    summary: `Registered ${ownership === "RENTAL" ? "rented" : "company-owned"} equipment ${code}${body.registrationNo ? ` (${body.registrationNo})` : ""}`,
    newValue: { code, ownership, typeId, monthlyRate, dailyRate, internalMonthlyCost },
  });
  return json({ equipment: await getEquipment(id), allocations: await getAllocations(id), documents: await getEquipmentDocuments(id) }, 201);
}
