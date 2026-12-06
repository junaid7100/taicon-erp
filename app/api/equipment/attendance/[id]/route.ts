import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEquipmentAttendance, isValidDate } from "@/lib/equipment";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// One equipment attendance record — Admin / Chief Admin only.
const ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const rec = await getEquipmentAttendance(id);
  if (!rec) return error("Attendance record not found", 404);
  return json({ attendance: rec });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const rec = await getEquipmentAttendance(id);
  if (!rec) return error("Attendance record not found", 404);
  const body = await req.json().catch(() => ({}));
  const db = getDb();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const oldValues: Record<string, unknown> = {};
  const newValues: Record<string, unknown> = {};
  if (body.statusId !== undefined) {
    if (!await validMasterValue(String(body.statusId), "EQUIPMENT_STATUS")) return error("Unknown equipment status", 400);
    sets.push("status_id = ?"); values.push(String(body.statusId));
    oldValues.statusId = rec.status_id; newValues.statusId = String(body.statusId);
  }
  if (body.date !== undefined) {
    if (!isValidDate(String(body.date))) return error("date must be YYYY-MM-DD", 400);
    sets.push("work_date = ?"); values.push(String(body.date));
    oldValues.date = rec.work_date; newValues.date = String(body.date);
  }
  if (body.projectId !== undefined) {
    const projectId = body.projectId ? String(body.projectId) : null;
    if (projectId) {
      const eq = await getDb().prepare("SELECT company_id FROM equipment WHERE id = ?").get(rec.equipment_id) as { company_id: string } | undefined;
      const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, eq?.company_id ?? "") as { id: string } | undefined;
      if (!proj) return error("Project not found in this equipment's company", 400);
    }
    sets.push("project_id = ?"); values.push(projectId);
    oldValues.projectId = rec.project_id; newValues.projectId = projectId;
  }
  if (body.comment !== undefined) {
    sets.push("comment = ?"); values.push(body.comment ? String(body.comment).trim() : null);
    oldValues.comment = rec.comment; newValues.comment = body.comment ?? null;
  }
  if (sets.length === 0) return error("Nothing to update", 400);
  try {
    await db.prepare(`UPDATE equipment_attendance SET ${sets.join(", ")}, updated_at = ? WHERE id = ?`).run(...values, nowIso(), id);
  } catch {
    return error("An attendance record already exists for that equipment, date and project", 409);
  }
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "EquipmentAttendance", recordId: id,
    summary: `Updated equipment attendance for ${rec.equipment_code ?? rec.equipment_id} on ${rec.work_date}${newValues.statusId ? ` to ${await masterValueLabel(String(newValues.statusId)) ?? ""}` : ""}`,
    oldValue: oldValues, newValue: newValues,
  });
  return json({ attendance: await getEquipmentAttendance(id) });
}
