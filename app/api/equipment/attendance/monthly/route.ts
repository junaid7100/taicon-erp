import { requireRoles, json, error } from "@/lib/api";
import { listEquipment, monthlyEquipmentTotals, isValidMonth, monthLabel } from "@/lib/equipment";

// Monthly equipment attendance — spec §9.2: per-equipment Used / Idle /
// Down / Utilisation for a month. Admin / Chief Admin only.
const ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const equipment = listEquipment({
    companyId: q.get("companyId") || undefined,
    projectId: q.get("projectId") || undefined,
    vendorId: q.get("vendorId") || undefined,
  });
  const rows = equipment.map((e) => ({ ...e, ...monthlyEquipmentTotals(e.id, month) }));
  const totals = {
    equipment: rows.length,
    usedDays: rows.reduce((s, r) => s + r.usedDays, 0),
    idleDays: rows.reduce((s, r) => s + r.idleDays, 0),
    downDays: rows.reduce((s, r) => s + r.downDays, 0),
    offHireDays: rows.reduce((s, r) => s + r.offHireDays, 0),
    recordedDays: rows.reduce((s, r) => s + r.recordedDays, 0),
  };
  return json({ month, monthLabel: monthLabel(month), equipment: rows, totals });
}
