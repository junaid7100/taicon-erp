import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getEquipment, getAllocations, transferEquipment, isValidDate } from "@/lib/equipment";

// Transfer equipment to a project (or back to company level) — spec §9.1.
// The record is never duplicated: the current allocation row is closed
// and a new one opened. Admin / Chief Admin only.
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles(["ADMIN", "CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const eq = await getEquipment(id);
  if (!eq) return error("Equipment not found", 404);
  const body = await req.json().catch(() => ({}));
  const projectId = body.projectId ? String(body.projectId) : null;
  if (projectId) {
    const proj = await getDb().prepare("SELECT id, name FROM projects WHERE id = ? AND company_id = ?").get(projectId, eq.company_id) as { id: string; name: string } | undefined;
    if (!proj) return error("Project not found in this company", 400);
  }
  const fromDate = body.date ? String(body.date) : new Date().toISOString().slice(0, 10);
  if (!isValidDate(fromDate)) return error("date must be YYYY-MM-DD", 400);
  if (eq.project_id === projectId) return error("Equipment is already allocated there", 400);
  const projectName = projectId
    ? ((await getDb().prepare("SELECT name FROM projects WHERE id = ?").get(projectId)) as { name: string }).name
    : "Company level";
  await transferEquipment(id, projectId, fromDate, body.notes ? String(body.notes) : null, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Equipment", recordId: id,
    summary: `Transferred equipment ${eq.equipment_code} to ${projectName}`,
    oldValue: { projectId: eq.project_id }, newValue: { projectId, fromDate },
  });
  return json({ equipment: await getEquipment(id), allocations: await getAllocations(id) });
}
