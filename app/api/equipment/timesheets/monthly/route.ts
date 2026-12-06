import { requireRoles, json, error } from "@/lib/api";
import { listEquipment, computeTimesheet, isValidMonth, monthLabel, round2 } from "@/lib/equipment";

// Monthly timesheets — spec §10.1: assets, used/idle days, rent total,
// utilisation for a month. Admin / Finance / Chief Admin.
const READ_ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const equipment = await listEquipment({
    companyId: q.get("companyId") || undefined,
    vendorId: q.get("vendorId") || undefined,
    ownership: q.get("ownership") || undefined,
  });
  const rows = await Promise.all(equipment.map(async (e) => await computeTimesheet(e.id, month)));
  const counted = rows.reduce((s, r) => s + r.usedDays + r.idleDays + r.downDays, 0);
  const summary = {
    month,
    monthLabel: monthLabel(month),
    equipment: rows.length,
    rented: rows.filter((r) => r.ownership === "RENTAL").length,
    owned: rows.filter((r) => r.ownership === "COMPANY_OWNED").length,
    usedDays: rows.reduce((s, r) => s + r.usedDays, 0),
    idleDays: rows.reduce((s, r) => s + r.idleDays, 0),
    downDays: rows.reduce((s, r) => s + r.downDays, 0),
    offHireDays: rows.reduce((s, r) => s + r.offHireDays, 0),
    billableDays: rows.reduce((s, r) => s + r.billableDays, 0),
    utilisation: counted === 0 ? null : round2((rows.reduce((s, r) => s + r.usedDays, 0) / counted) * 100),
    baseTotal: round2(rows.reduce((s, r) => s + r.baseAmount, 0)),
    vatTotal: round2(rows.reduce((s, r) => s + r.vatAmount, 0)),
    total: round2(rows.reduce((s, r) => s + r.totalAmount, 0)),
    idleExpenseTotal: round2(rows.reduce((s, r) => s + r.idleExpense, 0)),
  };
  return json({ summary, timesheets: rows });
}
