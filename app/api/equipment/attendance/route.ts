import { getDb, cuid, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { listEquipment, isValidDate, classifyStatus } from "@/lib/equipment";
import { validMasterValue, masterValueLabel } from "@/lib/finance";

// Daily equipment attendance — spec §9.2. Admin records attendance by
// date + project, from site/foreman information. Admin / Chief Admin only
// (HR has no equipment access; Finance reads timesheets, not attendance).
const ROLES = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const date = q.get("date") || new Date().toISOString().slice(0, 10);
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const companyId = q.get("companyId") || undefined;
  const projectId = q.get("projectId") || undefined;
  const equipment = await listEquipment({ companyId, projectId });
  const rows = await getDb()
    .prepare(
      `SELECT a.*, s.label AS status_label, s.code AS status_code
       FROM equipment_attendance a LEFT JOIN master_list_values s ON s.id = a.status_id
       WHERE a.work_date = ? ${projectId ? "AND (a.project_id = ? OR a.project_id IS NULL)" : ""}`
    )
    .all(date, ...(projectId ? [projectId] : [])) as unknown as Record<string, unknown>[];
  const byEquipment = new Map<string, Record<string, unknown>>();
  for (const r of rows) byEquipment.set(String(r.equipment_id), r);
  const statuses = await getDb().prepare("SELECT * FROM master_list_values WHERE type='EQUIPMENT_STATUS' AND is_active=1 ORDER BY sort_order, label").all() as Record<string, unknown>[];
  const statusList = statuses.map((s) => ({ ...s, class: classifyStatus({ code: s.code as string | null, label: s.label as string | null }) }));
  return json({
    date,
    equipment: equipment.map((e) => {
      const rec = byEquipment.get(e.id);
      return {
        ...e,
        attendance: rec ? { ...rec, status_class: classifyStatus({ code: rec.status_code as string | null, label: rec.status_label as string | null }) } : null,
      };
    }),
    statuses: statusList,
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const equipmentId = String(body.equipmentId || "");
  const eq = await getDb().prepare("SELECT id, equipment_code, company_id FROM equipment WHERE id = ?").get(equipmentId) as { id: string; equipment_code: string; company_id: string } | undefined;
  if (!eq) return error("Equipment not found", 404);
  const date = String(body.date || "");
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const statusId = String(body.statusId || "");
  if (!await validMasterValue(statusId, "EQUIPMENT_STATUS")) return error("Status is required (an active Equipment statuses value)", 400);
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const proj = await getDb().prepare("SELECT id FROM projects WHERE id = ? AND company_id = ?").get(projectId, eq.company_id) as { id: string } | undefined;
    if (!proj) return error("Project not found in this equipment's company", 400);
  }
  const db = getDb();
  const now = nowIso();
  const existing = await db.prepare(
    "SELECT id FROM equipment_attendance WHERE equipment_id = ? AND work_date = ? AND COALESCE(project_id, '') = COALESCE(?, '')"
  ).get(equipmentId, date, projectId) as { id: string } | undefined;
  const comment = body.comment ? String(body.comment).trim() : null;
  if (existing) {
    await db.prepare("UPDATE equipment_attendance SET status_id = ?, comment = ?, entered_by_id = ?, updated_at = ? WHERE id = ?").run(
      statusId, comment, auth.user.id, now, existing.id
    );
    await writeAudit({
      actor: auth.user, action: "UPDATE", recordType: "EquipmentAttendance", recordId: existing.id,
      summary: `Updated equipment attendance for ${eq.equipment_code} on ${date} to ${await masterValueLabel(statusId) ?? statusId}`,
      newValue: { statusId, date },
    });
    return json({ attendanceId: existing.id, updated: true });
  }
  const id = cuid();
  await db.prepare(
    `INSERT INTO equipment_attendance (id, equipment_id, project_id, work_date, status_id, comment, entered_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, equipmentId, projectId, date, statusId, comment, auth.user.id, now, now);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "EquipmentAttendance", recordId: id,
    summary: `Recorded equipment attendance for ${eq.equipment_code} on ${date}: ${await masterValueLabel(statusId) ?? statusId}`,
    newValue: { statusId, date },
  });
  return json({ attendanceId: id, updated: false }, 201);
}
