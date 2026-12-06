import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { allocationWithBalance, allocationBalance, listExpenses, isValidDate } from "@/lib/finance";

// One petty-cash allocation — spec §7.1. Detail shows the computed
// balance plus every expense and worker advance that reduced it, so the
// spec example (5,000 − 3,700 − 500 = 800) traces back to its rows.
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const allocation = await allocationWithBalance(id);
  if (!allocation) return error("Petty-cash allocation not found", 404);
  const expenses = await listExpenses({ allocationId: id });
  const advances = await getDb()
    .prepare(
      `SELECT ea.*, e.full_name AS employee_name, e.employee_code AS employee_code
       FROM petty_cash_advance_links l
       JOIN employee_advances ea ON ea.id = l.advance_id
       LEFT JOIN employees e ON e.id = ea.employee_id
       WHERE l.allocation_id = ? ORDER BY ea.advance_date DESC`
    )
    .all(id) as unknown as Record<string, unknown>[];
  const attachments = await getDb()
    .prepare("SELECT id, original_name, mime_type, size_bytes, created_at FROM file_assets WHERE owner_type = 'PettyCashAllocation' AND owner_id = ? ORDER BY created_at DESC")
    .all(id) as Record<string, unknown>[];
  return json({ allocation, expenses, advances, attachments });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const allocation = await allocationWithBalance(id);
  if (!allocation) return error("Petty-cash allocation not found", 404);
  const body = await req.json().catch(() => ({}));
  const changes: Record<string, unknown> = {};
  if (body.foremanName !== undefined) {
    const name = String(body.foremanName || "").trim();
    if (!name) return error("Recipient (foreman name) is required", 400);
    changes.foreman_name = name;
  }
  if (body.date !== undefined) {
    if (!isValidDate(String(body.date))) return error("date must be YYYY-MM-DD", 400);
    changes.allocation_date = String(body.date);
  }
  if (body.amount !== undefined) {
    const n = Number(body.amount);
    if (!Number.isFinite(n) || n <= 0) return error("amount must be more than 0", 400);
    // An allocation may not be reduced below what has already been spent
    // from it — that would make the remaining balance negative.
    const balance = await allocationBalance(id);
    if (n < balance.spent) {
      return error(`Amount cannot be reduced below SAR ${balance.spent} — that much has already been spent from this allocation`, 400);
    }
    changes.amount = n;
  }
  if (body.reference !== undefined) changes.reference = String(body.reference || "").trim() || null;
  if (body.notes !== undefined) changes.notes = String(body.notes || "").trim() || null;
  if (body.attachmentFileId !== undefined) {
    if (body.attachmentFileId) {
      const f = await getDb().prepare("SELECT id FROM file_assets WHERE id = ?").get(body.attachmentFileId) as { id: string } | undefined;
      if (!f) return error("Attachment file not found", 400);
    }
    changes.attachment_file_id = body.attachmentFileId || null;
  }
  if (Object.keys(changes).length === 0) return error("Nothing to update", 400);
  const cols = Object.keys(changes);
  await getDb()
    .prepare(`UPDATE petty_cash_allocations SET ${cols.map((c) => `${c} = ?`).join(", ")}, updated_at = ? WHERE id = ?`)
    .run(...(Object.values(changes) as (string | number | null)[]), nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "PettyCashAllocation", recordId: id,
    summary: `Updated petty-cash allocation of SAR ${allocation.amount} to ${allocation.foreman_name}`,
    oldValue: { amount: allocation.amount, foremanName: allocation.foreman_name, reference: allocation.reference },
    newValue: changes,
  });
  return json({ allocation: await allocationWithBalance(id) });
}
