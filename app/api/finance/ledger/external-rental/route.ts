import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { isValidDate } from "@/lib/ledger";
import { validMasterValue } from "@/lib/finance";
import { getEquipment } from "@/lib/equipment";

// External rental income (spec §11). Chunk 4 left this with no table:
// the income for renting a company asset out externally is recorded
// here, linked by equipment, and read by the ledger as money-in.
// Recording income for an equipment also marks the asset
// externally-rented (equipment.external_rental = 1), and the days the
// rental covers count as utilised, not idle (lib/equipment.ts).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const where: string[] = [];
  const params: string[] = [];
  if (q.get("equipmentId")) { where.push("r.equipment_id = ?"); params.push(q.get("equipmentId")!); }
  const rows = await getDb()
    .prepare(
      `SELECT r.*, e.equipment_code AS equipment_code, e.registration_no AS registration_no,
         c.name AS company_name, pm.label AS payment_method_label, u.full_name AS entered_by_name
       FROM external_rental_income r
       JOIN equipment e ON e.id = r.equipment_id
       LEFT JOIN companies c ON c.id = e.company_id
       LEFT JOIN master_list_values pm ON pm.id = r.payment_method_id
       LEFT JOIN users u ON u.id = r.created_by_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY r.rental_from DESC, r.created_at DESC`
    )
    .all(...params) as Record<string, unknown>[];
  const equipment = await getDb()
    .prepare("SELECT id, equipment_code, registration_no FROM equipment ORDER BY equipment_code")
    .all() as Record<string, unknown>[];
  return json({ entries: rows, total: rows.reduce((s, r) => s + Number(r.amount ?? 0), 0), equipment });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const equipment = await getEquipment(String(body.equipmentId || ""));
  if (!equipment) return error("Equipment not found", 400);
  const rentalFrom = String(body.rentalFrom || body.from || "");
  const rentalTo = String(body.rentalTo || body.to || "");
  if (!isValidDate(rentalFrom) || !isValidDate(rentalTo)) return error("rentalFrom and rentalTo must be YYYY-MM-DD", 400);
  if (rentalFrom > rentalTo) return error("rentalFrom must not be after rentalTo", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const paymentMethodId = body.paymentMethodId ? String(body.paymentMethodId) : null;
  if (paymentMethodId && !await validMasterValue(paymentMethodId, "PAYMENT_METHOD")) return error("Payment method must be an active payment method", 400);
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO external_rental_income (id, equipment_id, rental_from, rental_to, amount, renter, reference,
       payment_method_id, notes, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, equipment.id, rentalFrom, rentalTo, amount,
    body.renter ? String(body.renter).trim() : null,
    body.reference ? String(body.reference).trim() : null,
    paymentMethodId, body.notes ? String(body.notes).trim() : null,
    auth.user.id, now, now
  );
  // The asset is rented out externally now: mark it so, so its covered
  // days count as utilised, not idle (spec §11).
  if (equipment.external_rental !== 1) {
    await db.prepare("UPDATE equipment SET external_rental = 1, updated_at = ? WHERE id = ?").run(now, equipment.id);
  }
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "ExternalRentalIncome", recordId: id,
    summary: `Recorded external rental income of SAR ${amount} for ${equipment.equipment_code} (${rentalFrom} – ${rentalTo}); asset marked externally rented`,
    newValue: { equipmentId: equipment.id, rentalFrom, rentalTo, amount },
  });
  return json({ entry: { id, equipmentId: equipment.id, rentalFrom, rentalTo, amount } }, 201);
}
