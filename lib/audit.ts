// Audit trail (spec §17): every important create/update/deactivate, approval
// decision and password action is written here with the real actor name.
// The live system displayed "Unknown" for every event — that bug is fixed by
// storing actorName denormalised at write time (see prisma/schema.prisma).
import { getDb, cuid, nowIso, type SessionUser } from "./db";

export const AUDIT_ACTIONS = [
  "CREATE",
  "UPDATE",
  "DEACTIVATE",
  "REACTIVATE",
  "APPROVAL_REQUESTED",
  "APPROVE",
  "REJECT",
  "USER_CREATE",
  "USER_DEACTIVATE",
  "USER_ACTIVATE",
  "PASSWORD_RESET",
  "PASSWORD_CHANGE",
  "LOGIN",
] as const;

export async function writeAudit(input: {
  actor: SessionUser | null;
  action: string;
  recordType: string;
  recordId?: string;
  summary: string;
  oldValue?: unknown;
  newValue?: unknown;
}) {
  const db = getDb();
  await db.prepare(
    `INSERT INTO audit_events (id, actor_id, actor_name, actor_username, action, record_type, record_id, summary, old_value, new_value, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    cuid(),
    input.actor?.id ?? null,
    input.actor?.fullName ?? "System",
    input.actor?.username ?? null,
    input.action,
    input.recordType,
    input.recordId ?? null,
    input.summary,
    input.oldValue === undefined ? null : JSON.stringify(input.oldValue),
    input.newValue === undefined ? null : JSON.stringify(input.newValue),
    nowIso()
  );
}

export interface AuditRow {
  id: string;
  actor_name: string;
  actor_username: string | null;
  action: string;
  record_type: string;
  record_id: string | null;
  summary: string;
  old_value: string | null;
  new_value: string | null;
  created_at: string;
}
