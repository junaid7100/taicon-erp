import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, getVendorDeduction, DEDUCTION_TRANSITIONS, isValidDate } from "@/lib/equipment";

// One vendor deduction — Finance only. Status transitions (spec §10.3)
// plus reason/reference edits while nothing is applied yet. APPLIED and
// CANCELLED are terminal. Money is applied via .../[dedId]/apply.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; dedId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id, dedId } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const ded = await getVendorDeduction(dedId);
  if (!ded || ded.vendor_id !== id) return error("Deduction not found", 404);
  const applications = await getDb().prepare("SELECT * FROM vendor_deduction_applications WHERE deduction_id = ? ORDER BY created_at").all(dedId);
  return json({ deduction: ded, applications });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; dedId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id, dedId } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const ded = await getVendorDeduction(dedId);
  if (!ded || ded.vendor_id !== id) return error("Deduction not found", 404);
  const body = await req.json().catch(() => ({}));
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  if (body.status !== undefined) {
    const next = String(body.status);
    const allowed = DEDUCTION_TRANSITIONS[ded.status] ?? [];
    if (!allowed.includes(next)) {
      return error(`Deduction is ${ded.status} — it cannot move to ${next}`, 400);
    }
    if (next === "CANCELLED") {
      const reason = body.cancelReason ? String(body.cancelReason).trim() : "";
      if (!reason) return error("Cancelling a deduction needs a reason", 400);
      sets.push("cancel_reason = ?"); values.push(reason);
      oldValues.cancelReason = ded.cancel_reason; newValues.cancelReason = reason;
    }
    if (next === "PARTIALLY_APPLIED" || next === "APPLIED") {
      return error("Apply money with POST .../deductions/[id]/apply — status follows the applied amount", 400);
    }
    sets.push("status = ?"); values.push(next);
    oldValues.status = ded.status; newValues.status = next;
  }
  if (body.reason !== undefined) {
    sets.push("reason = ?"); values.push(body.reason ? String(body.reason).trim() : null);
    oldValues.reason = ded.reason; newValues.reason = body.reason ?? null;
  }
  if (body.reference !== undefined) {
    sets.push("reference = ?"); values.push(body.reference ? String(body.reference).trim() : null);
    oldValues.reference = ded.reference; newValues.reference = body.reference ?? null;
  }
  if (body.date !== undefined) {
    if (!isValidDate(String(body.date))) return error("date must be YYYY-MM-DD", 400);
    sets.push("deduction_date = ?"); values.push(String(body.date));
    oldValues.date = ded.deduction_date; newValues.date = String(body.date);
  }
  if (body.amount !== undefined) {
    if (ded.applied_amount > 0) return error("A deduction with money already applied cannot change its amount", 400);
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
    sets.push("amount = ?"); values.push(amount);
    oldValues.amount = ded.amount; newValues.amount = amount;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  await db.prepare(`UPDATE vendor_deductions SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), dedId);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "VendorDeduction", recordId: dedId,
    summary: `Updated deduction of SAR ${ded.amount} for vendor ${vendor.name}${newValues.status ? ` → ${newValues.status}` : ""}`,
    oldValue: oldValues, newValue: newValues,
  });
  return json({ deduction: await getVendorDeduction(dedId) });
}
