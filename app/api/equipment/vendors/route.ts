import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listVendors, getVendor } from "@/lib/equipment";

// Vendor register — spec §10.3. Vendors have no ERP login (spec §1/§3);
// the register holds contact details only. Financials (deductions,
// advances, payments) have their own Finance-only routes.
// Reads: Admin / Finance / Chief Admin. Create: Admin / Finance /
// Chief Admin (the register is shared by equipment operations and
// vendor finance).
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const vendors = await listVendors(q.get("companyId") || undefined);
  return json({ vendors, totals: { vendors: vendors.length, equipment: vendors.reduce((s, v) => s + v.equipment_count, 0) } });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const companyId = String(body.companyId || "");
  const company = await getDb().prepare("SELECT id FROM companies WHERE id = ?").get(companyId) as { id: string } | undefined;
  if (!company) return error("Company is required", 400);
  const name = String(body.name || "").trim();
  if (!name) return error("Vendor name is required", 400);
  const id = cuid();
  const now = nowIso();
  await getDb()
    .prepare(
      `INSERT INTO vendors (id, company_id, name, contact_person, phone, email, address, notes, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    )
    .run(
      id, companyId, name,
      String(body.contactPerson || "").trim() || null, String(body.phone || "").trim() || null,
      String(body.email || "").trim() || null, String(body.address || "").trim() || null,
      String(body.notes || "").trim() || null, auth.user.id, now, now
    );
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Vendor", recordId: id,
    summary: `Registered vendor ${name}`,
    newValue: { name, companyId },
  });
  return json({ vendor: await getVendor(id) }, 201);
}
