import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getVendor, vendorAccount, isValidDate, isValidMonth, monthLabel, monthRange, round2 } from "@/lib/equipment";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// Vendor payments — spec §10.3. Finance only. A payment is recorded
// against one rent month and is BLOCKED (400) when it exceeds that
// month's remaining balance (payable − paid) — the same computed-balance
// + hard-block pattern as petty cash (Chunk 3). Recording a payment
// consumes the prior advances that were part of that month's payable:
// they are marked applied_in_month = month, so they never offset a
// later month as well.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const payments = await getDb().prepare(
    `SELECT p.*, m.label AS payment_method_label FROM vendor_payments p
     LEFT JOIN master_list_values m ON m.id = p.payment_method_id
     WHERE p.vendor_id = ? ORDER BY p.payment_date DESC, p.created_at DESC`
  ).all(id);
  return json({ vendor, payments });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const body = await req.json().catch(() => ({}));
  const month = String(body.month || "");
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const paymentMethodId = String(body.paymentMethodId || "");
  if (!await validMasterValue(paymentMethodId, "PAYMENT_METHOD")) return error("Payment method is required (an active Payment methods value)", 400);
  const account = await vendorAccount(id, month);
  const remaining = round2(account.payable - account.paid);
  if (amount > remaining) {
    return error(`Payment of SAR ${amount} exceeds the remaining balance of SAR ${remaining} for ${monthLabel(month)} — record a smaller payment`, 400);
  }
  const db = getDb();
  const now = nowIso();
  const payId = cuid();
  await db.prepare(
    `INSERT INTO vendor_payments (id, vendor_id, month, payment_date, amount, payment_method_id, reference, notes, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    payId, id, month, date, amount, paymentMethodId,
    body.reference ? String(body.reference).trim() : null,
    body.notes ? String(body.notes).trim() : null,
    auth.user.id, now, now
  );
  // Consume the prior advances that were part of this month's payable.
  await db.prepare(
    "UPDATE vendor_advances SET applied_in_month = ?, updated_at = ? WHERE vendor_id = ? AND advance_date <= ? AND (applied_in_month IS NULL OR applied_in_month = ?)"
  ).run(month, now, id, monthRange(month).end, month);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "VendorPayment", recordId: payId,
    summary: `Paid SAR ${amount} to vendor ${vendor.name} for ${monthLabel(month)} rent (${await masterValueLabel(paymentMethodId) ?? ""}); balance SAR ${round2(remaining - amount)}`,
    newValue: { amount, month, date },
  });
  const payment = await db.prepare("SELECT * FROM vendor_payments WHERE id = ?").get(payId);
  return json({ payment, account: await vendorAccount(id, month) }, 201);
}
