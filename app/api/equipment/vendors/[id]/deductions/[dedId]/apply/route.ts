import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, getVendorDeduction, applyDeduction, isValidMonth, monthLabel } from "@/lib/equipment";

// Apply part (or all) of a deduction against a rent month — spec §10.3.
// Finance only. The status follows the applied amount:
// partially applied → PARTIALLY_APPLIED, fully applied → APPLIED.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function POST(req: Request, { params }: { params: Promise<{ id: string; dedId: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id, dedId } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const ded = await getVendorDeduction(dedId);
  if (!ded || ded.vendor_id !== id) return error("Deduction not found", 404);
  const body = await req.json().catch(() => ({}));
  const month = String(body.month || "");
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  try {
    const updated = await applyDeduction(dedId, month, amount, auth.user.id);
    await writeAudit({
      actor: auth.user, action: "UPDATE", recordType: "VendorDeduction", recordId: dedId,
      summary: `Applied SAR ${amount} of the SAR ${ded.amount} deduction to ${monthLabel(month)} rent for vendor ${vendor.name} — now ${updated.status}`,
      oldValue: { appliedAmount: ded.applied_amount, status: ded.status },
      newValue: { appliedAmount: updated.applied_amount, status: updated.status, month },
    });
    return json({ deduction: updated });
  } catch (e) {
    return error(e instanceof Error ? e.message : "Could not apply the deduction", 400);
  }
}
