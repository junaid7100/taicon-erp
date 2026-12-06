import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

// Spec §17: material edits go through a change request (old / new / reason).
// Anyone may request; only Chief Admin decides (see [id]/decide).
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const status = new URL(req.url).searchParams.get("status") || "PENDING";
  const rows = (
    status === "ALL"
      ? await getDb().prepare("SELECT a.*, u.full_name AS requested_by_name FROM approval_requests a JOIN users u ON u.id=a.requested_by_id ORDER BY a.created_at DESC").all()
      : await getDb().prepare("SELECT a.*, u.full_name AS requested_by_name FROM approval_requests a JOIN users u ON u.id=a.requested_by_id WHERE a.status=? ORDER BY a.created_at DESC").all(status)
  ) as Record<string, unknown>[];
  return json({ approvals: rows });
}

export async function POST(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  if (!body.recordType || !body.recordId || !body.reason) return error("Record type, record id and reason are required", 400);
  const id = cuid();
  const now = nowIso();
  await getDb()
    .prepare("INSERT INTO approval_requests (id, record_type, record_id, field, old_value, new_value, reason, requested_by_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)")
    .run(id, body.recordType, body.recordId, body.field ?? null, body.oldValue ? JSON.stringify(body.oldValue) : null, body.newValue ? JSON.stringify(body.newValue) : null, body.reason, auth.user.id, now, now);
  await writeAudit({ actor: auth.user, action: "APPROVAL_REQUESTED", recordType: body.recordType, recordId: body.recordId, summary: `Requested change to ${body.recordType} (${body.field ?? "record"}): ${body.reason}`, newValue: body.newValue });
  return json({ approval: { id } }, 201);
}
