import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

// Edit or remove one occupation → required-document rule (spec §5.2).
// Removing a rule is a config change, audited; it never deletes documents.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const before = await getDb().prepare("SELECT * FROM occupation_requirements WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!before) return error("Requirement not found", 404);
  const body = await req.json().catch(() => ({}));
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  if (body.required !== undefined) { sets.push("required = ?"); values.push(body.required ? 1 : 0); }
  if (body.notes !== undefined) { sets.push("notes = ?"); values.push(String(body.notes).trim() || null); }
  if (sets.length === 0) return json({ requirement: before });
  await getDb().prepare(`UPDATE occupation_requirements SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "OccupationRequirement", recordId: id, summary: "Updated occupation document requirement", oldValue: before, newValue: body });
  return json({ requirement: await getDb().prepare("SELECT * FROM occupation_requirements WHERE id = ?").get(id) });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const before = await getDb()
    .prepare(
      `SELECT r.*, o.label AS occupation, t.label AS document_type FROM occupation_requirements r
       JOIN master_list_values o ON o.id = r.occupation_id
       JOIN master_list_values t ON t.id = r.document_type_id WHERE r.id = ?`
    )
    .get(id) as Record<string, unknown> | undefined;
  if (!before) return error("Requirement not found", 404);
  await getDb().prepare("DELETE FROM occupation_requirements WHERE id = ?").run(id);
  await writeAudit({ actor: auth.user, action: "DEACTIVATE", recordType: "OccupationRequirement", recordId: id, summary: `Removed required-document rule: ${before.document_type} for ${before.occupation}`, oldValue: before });
  return json({ ok: true });
}
