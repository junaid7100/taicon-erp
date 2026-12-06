import { getDb, nowIso } from "@/lib/db";
import { requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { applyApprovedChange } from "@/lib/approvals";

// Chief Admin only. The decision is audited; on APPROVE the new value is
// applied to the underlying record in the same step (Chunk 7, spec §17 —
// the approval row always keeps old + new values). The apply runs BEFORE
// the request is marked decided: if the type or field is not in the
// apply allowlist, or the record no longer exists, or the new value
// fails validation, the decide returns 400 and the request stays
// PENDING, so Chief Admin can reject it instead. Nothing is applied
// silently or partially.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("decideApprovals");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const decision = String(body.decision || "").toUpperCase();
  if (decision !== "APPROVE" && decision !== "REJECT") return error("decision must be APPROVE or REJECT", 400);
  const row = await getDb().prepare("SELECT * FROM approval_requests WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("Approval request not found", 404);
  if (row.status !== "PENDING") return error("This request has already been decided", 409);
  let appliedSummary = "";
  if (decision === "APPROVE") {
    try {
      const applied = await applyApprovedChange(
        {
          id: String(row.id),
          record_type: String(row.record_type),
          record_id: String(row.record_id),
          field: (row.field as string | null) ?? null,
          old_value: (row.old_value as string | null) ?? null,
          new_value: (row.new_value as string | null) ?? null,
          reason: String(row.reason ?? ""),
        },
        auth.user
      );
      appliedSummary = applied.summary;
    } catch (e) {
      return error(e instanceof Error ? e.message : "The approved change could not be applied", 400);
    }
  }
  const now = nowIso();
  await getDb()
    .prepare("UPDATE approval_requests SET status=?, decided_by_id=?, decided_at=?, decision_reason=?, updated_at=? WHERE id=?")
    .run(decision === "APPROVE" ? "APPROVED" : "REJECTED", auth.user.id, now, body.decisionReason ?? null, now, id);
  await writeAudit({ actor: auth.user, action: decision === "APPROVE" ? "APPROVE" : "REJECT", recordType: String(row.record_type), recordId: String(row.record_id), summary: `${decision === "APPROVE" ? "Approved" : "Rejected"} change to ${row.record_type}${appliedSummary ? ` — ${appliedSummary}` : ""}${body.decisionReason ? `: ${body.decisionReason}` : ""}`, oldValue: row.old_value ? JSON.parse(String(row.old_value)) : undefined, newValue: row.new_value ? JSON.parse(String(row.new_value)) : undefined });
  return json({ ok: true, status: decision === "APPROVE" ? "APPROVED" : "REJECTED", applied: appliedSummary || undefined });
}
