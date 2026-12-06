import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listStructures, structureWithProgress, listStructureTypes, listWorkComponents,
  validateStructureInput, resolveComponents, insertStructure,
} from "@/lib/structures";

// Structures register — spec §13. Reads: Admin / Finance / Chief Admin
// (Finance reads the register to record claims against a structure; HR
// has no structures access, spec §3). Create / edit: Admin / Chief Admin.
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles(["FINANCE", "ADMIN", "CHIEF_ADMIN"]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const structures = await Promise.all((await listStructures({
    companyId: q.get("companyId") || undefined,
    projectId: q.get("projectId") || undefined,
    typeId: q.get("typeId") || undefined,
    includeInactive: q.get("includeInactive") === "1",
  })).map(structureWithProgress));
  const companies = await getDb().prepare("SELECT id, name FROM companies ORDER BY name").all() as { id: string; name: string }[];
  const projects = await getDb().prepare("SELECT id, company_id, name FROM projects ORDER BY name").all() as { id: string; company_id: string; name: string }[];
  return json({
    structures,
    totals: {
      structures: structures.length,
      active: structures.filter((s) => s.is_active).length,
      notStarted: structures.filter((s) => s.status === "NOT_STARTED").length,
      partiallyComplete: structures.filter((s) => s.status === "PARTIALLY_COMPLETE").length,
      complete: structures.filter((s) => s.status === "COMPLETE").length,
      claimedTotal: structures.reduce((sum, s) => sum + (s.claimed_total ?? 0), 0),
    },
    companies,
    projects,
    structureTypes: await listStructureTypes(),
    workComponents: await listWorkComponents(),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = {
    reference: String(body.reference || ""),
    typeId: String(body.typeId || ""),
    companyId: String(body.companyId || ""),
    projectId: body.projectId ? String(body.projectId) : null,
    location: body.location ? String(body.location) : null,
    totalWeight: Number(body.totalWeight),
    components: Array.isArray(body.components) ? body.components : [],
  };
  const err = await validateStructureInput(input);
  if (err) return error(err, 400);
  const resolved = await resolveComponents(input.components);
  if (resolved.error) return error(resolved.error, 400);
  const structure = await insertStructure(input, resolved.resolved, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Structure", recordId: structure.id,
    summary: `Added structure ${structure.reference} (${structure.total_weight} t)`,
    newValue: { reference: input.reference, typeId: input.typeId, totalWeight: input.totalWeight, components: resolved.resolved },
  });
  return json({ structure: await structureWithProgress(structure) }, 201);
}
