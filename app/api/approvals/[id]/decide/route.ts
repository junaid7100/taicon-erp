import { getDb, nowIso } from "@/lib/db";
import { requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

// Chief Admin only. The decision is audited; applying the approved new value
// to the underlying record is the responsibility of the chunk that owns that
// record type (the approval row always keeps old + new values).
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("decideApprovals");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const decision = String(body.decision || "").toUpperCase();
  if (decision !== "APPROVE" && decision !== "REJECT") return error("decision must be APPROVE or REJECT", 400);
  const row = getDb().prepare("SELECT * FROM approval_requests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("Approval request not found", 404);
  if (row.status !== "PENDING") return error("This request has already been decided", 409);
  const now = nowIso();
  getDb()
    .prepare("UPDATE approval_requests SET status=?, decided_by_id=?, decided_at=?, decision_reason=?, updated_at=? WHERE id=?")
    .run(decision === "APPROVE" ? "APPROVED" : "REJECTED", auth.user.id, now, body.decisionReason ?? null, now, id);
  writeAudit({ actor: auth.user, action: decision === "APPROVE" ? "APPROVE" : "REJECT", recordType: String(row.record_type), recordId: String(row.record_id), summary: `${decision === "APPROVE" ? "Approved" : "Rejected"} change to ${row.record_type}${body.decisionReason ? `: ${body.decisionReason}` : ""}`, oldValue: row.old_value ? JSON.parse(String(row.old_value)) : undefined, newValue: row.new_value ? JSON.parse(String(row.new_value)) : undefined });
  return json({ ok: true, status: decision === "APPROVE" ? "APPROVED" : "REJECTED" });
}
