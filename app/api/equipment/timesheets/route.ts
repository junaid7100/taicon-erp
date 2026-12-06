import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listEquipment, computeTimesheet, generateTimesheet, getTimesheetSnapshotFor,
  isValidMonth, monthLabel, round2,
} from "@/lib/equipment";

// Timesheets — spec §10–§11. Per equipment per month, computed live from
// attendance + rates (computeTimesheet, lib/equipment.ts), so the numbers
// always reflect current attendance. POST generates the month-end
// snapshot (idempotent re-generate). Non-VAT amount first, then VAT.
// GET: Admin / Finance / Chief Admin. Generate: Finance / Chief Admin.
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
  const timesheets = await Promise.all(equipment.map(async (e) => {
    const t = await computeTimesheet(e.id, month);
    const snapshot = await getTimesheetSnapshotFor(e.id, month);
    return { ...t, generatedAt: snapshot ? snapshot.updated_at : null };
  }));
  const totals = {
    equipment: timesheets.length,
    usedDays: timesheets.reduce((s, t) => s + t.usedDays, 0),
    idleDays: timesheets.reduce((s, t) => s + t.idleDays, 0),
    baseTotal: round2(timesheets.reduce((s, t) => s + t.baseAmount, 0)),
    vatTotal: round2(timesheets.reduce((s, t) => s + t.vatAmount, 0)),
    total: round2(timesheets.reduce((s, t) => s + t.totalAmount, 0)),
    idleExpenseTotal: round2(timesheets.reduce((s, t) => s + t.idleExpense, 0)),
  };
  return json({ month, monthLabel: monthLabel(month), timesheets, totals });
}

export async function POST(req: Request) {
  const auth = await requireRoles(["FINANCE", "CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const equipmentId = String(body.equipmentId || "");
  const month = String(body.month || "");
  if (!equipmentId) return error("equipmentId is required", 400);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  try {
    const snapshot = await generateTimesheet(equipmentId, month, auth.user.id);
    await writeAudit({
      actor: auth.user, action: "CREATE", recordType: "EquipmentTimesheet", recordId: snapshot.id,
      summary: `Generated timesheet for ${snapshot.equipmentCode ?? equipmentId} — ${monthLabel(month)}: ${snapshot.usedDays} used days, base SAR ${snapshot.baseAmount}${snapshot.idleExpense > 0 ? `, idle expense SAR ${snapshot.idleExpense}` : ""}`,
      newValue: { month, usedDays: snapshot.usedDays, baseAmount: snapshot.baseAmount, totalAmount: snapshot.totalAmount },
    });
    return json({ timesheet: snapshot }, 201);
  } catch (e) {
    return error(e instanceof Error ? e.message : "Could not generate the timesheet", 400);
  }
}
