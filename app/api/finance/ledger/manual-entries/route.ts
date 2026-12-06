import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { isValidDate } from "@/lib/ledger";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// Manual money-in / money-out entries (spec §8/§14): Finance records
// other approved project income — or a cost that comes from no other
// module — as a dated entry with a free-text category, party and
// reference. Clearly marked as manual in the ledger view, audited, and
// never edited or deleted afterwards: a wrong entry is corrected with a
// reversing manual entry (same rule as claims, Chunk 6).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const where: string[] = [];
  const params: string[] = [];
  if (q.get("companyId")) { where.push("m.company_id = ?"); params.push(q.get("companyId")!); }
  if (q.get("projectId")) { where.push("m.project_id = ?"); params.push(q.get("projectId")!); }
  if (q.get("direction") === "IN" || q.get("direction") === "OUT") { where.push("m.direction = ?"); params.push(q.get("direction")!); }
  const rows = await getDb()
    .prepare(
      `SELECT m.*, c.name AS company_name, p.name AS project_name,
         pm.label AS payment_method_label, u.full_name AS entered_by_name
       FROM manual_ledger_entries m
       LEFT JOIN companies c ON c.id = m.company_id
       LEFT JOIN projects p ON p.id = m.project_id
       LEFT JOIN master_list_values pm ON pm.id = m.payment_method_id
       LEFT JOIN users u ON u.id = m.created_by_id
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY m.entry_date DESC, m.created_at DESC`
    )
    .all(...params) as Record<string, unknown>[];
  const totals = {
    count: rows.length,
    moneyIn: rows.filter((r) => r.direction === "IN").reduce((s, r) => s + Number(r.amount ?? 0), 0),
    moneyOut: rows.filter((r) => r.direction === "OUT").reduce((s, r) => s + Number(r.amount ?? 0), 0),
  };
  return json({ entries: rows, totals });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const db = getDb();
  const companyId = String(body.companyId || "");
  const company = await db.prepare("SELECT id, name FROM companies WHERE id = ?").get(companyId) as { id: string; name: string } | undefined;
  if (!company) return error("Company not found", 400);
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const project = await db.prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, companyId) as { id: string } | undefined;
    if (!project) return error("Project not found in this company", 400);
  }
  const direction = String(body.direction || "").toUpperCase();
  if (direction !== "IN" && direction !== "OUT") return error("direction must be IN or OUT", 400);
  const category = String(body.category || "").trim();
  if (!category) return error("Category is required", 400);
  const amount = Number(body.amount);
  if (!Number.isFinite(amount) || amount <= 0) return error("amount must be more than 0", 400);
  const entryDate = String(body.entryDate || body.date || "");
  if (!isValidDate(entryDate)) return error("entryDate must be YYYY-MM-DD", 400);
  const paymentMethodId = body.paymentMethodId ? String(body.paymentMethodId) : null;
  if (paymentMethodId && !await validMasterValue(paymentMethodId, "PAYMENT_METHOD")) return error("Payment method must be an active payment method", 400);
  const id = cuid();
  const now = nowIso();
  await db.prepare(
    `INSERT INTO manual_ledger_entries (id, company_id, project_id, direction, category, amount, entry_date,
       party, reference, payment_method_id, notes, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, companyId, projectId, direction, category, amount, entryDate,
    body.party ? String(body.party).trim() : null,
    body.reference ? String(body.reference).trim() : null,
    paymentMethodId, body.notes ? String(body.notes).trim() : null,
    auth.user.id, now, now
  );
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "ManualLedgerEntry", recordId: id,
    summary: `Recorded manual money-${direction === "IN" ? "in" : "out"} of SAR ${amount} (${category}${projectId ? ", project" : ", company level"})`,
    newValue: { direction, category, amount, entryDate },
  });
  return json({ entry: { id, direction, category, amount, entryDate } }, 201);
}
