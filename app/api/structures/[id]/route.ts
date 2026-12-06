import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  getStructure, structureWithProgress, listProgressEntries, listClaims,
  validateStructureInput, resolveComponents, replaceStructureComponents,
  type StructureInput,
} from "@/lib/structures";

// One structure — spec §13. Reads: Admin / Finance / Chief Admin (HR has
// no structures access). Edit: Admin / Chief Admin only.
const READ = ["FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const structure = await getStructure(id);
  if (!structure) return error("Structure not found", 404);
  return json({
    structure: await structureWithProgress(structure),
    progress: await listProgressEntries({ structureId: id }),
    claims: await listClaims({ structureId: id }),
  });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const structure = await getStructure(id);
  if (!structure) return error("Structure not found", 404);
  const body = await req.json().catch(() => ({}));
  // Merge the body over the stored row, then validate the merged
  // structure exactly like a create (same rules, same reference
  // uniqueness within the company).
  const merged: StructureInput = {
    reference: body.reference !== undefined ? String(body.reference) : structure.reference,
    typeId: body.typeId ? String(body.typeId) : structure.type_id,
    companyId: body.companyId ? String(body.companyId) : structure.company_id,
    projectId: body.projectId !== undefined ? (body.projectId ? String(body.projectId) : null) : structure.project_id,
    location: body.location !== undefined ? (body.location ? String(body.location) : null) : structure.location,
    totalWeight: body.totalWeight !== undefined ? Number(body.totalWeight) : structure.total_weight,
    components: Array.isArray(body.components) ? body.components : [],
  };
  const componentsGiven = Array.isArray(body.components);
  if (!componentsGiven) {
    // No component list supplied — keep the current links.
    merged.components = ((await structureWithProgress(structure)).components || []).map((c) => ({
      componentId: c.component_id,
      plannedWeight: c.planned_weight,
    }));
  }
  const err = await validateStructureInput(merged, id);
  if (err) return error(err, 400);
  const resolved = await resolveComponents(merged.components);
  if (resolved.error) return error(resolved.error, 400);
  const db = getDb();
  const now = nowIso();
  const sets: string[] = [];
  const values: (string | number | null)[] = [];
  const push = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); values.push(v); };
  push("reference", merged.reference.trim());
  push("type_id", merged.typeId);
  push("company_id", merged.companyId);
  push("project_id", merged.projectId ?? null);
  push("location", merged.location?.trim() || null);
  push("total_weight", merged.totalWeight);
  if (body.isActive !== undefined) push("is_active", body.isActive ? 1 : 0);
  push("updated_at", now);
  await db.prepare(`UPDATE structures SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
  if (componentsGiven) await replaceStructureComponents(id, resolved.resolved, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "Structure", recordId: id,
    summary: `Updated structure ${merged.reference.trim()}`,
    oldValue: { reference: structure.reference, totalWeight: structure.total_weight },
    newValue: { reference: merged.reference.trim(), totalWeight: merged.totalWeight, components: resolved.resolved },
  });
  return json({ structure: await structureWithProgress((await getStructure(id))!) });
}
