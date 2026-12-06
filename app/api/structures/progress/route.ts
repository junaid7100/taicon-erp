import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listProgressEntries, listStructures, listWorkComponents, structureProgress,
  validateProgressInput, insertProgressEntry, PROGRESS_STATUS_LABELS,
  type ProgressStatus,
} from "@/lib/structures";

// Progress — spec §13. "Click a status to advance it": Not Started /
// Partially Complete / Complete. Reads: Admin / Finance / Chief Admin.
// Recording progress: Admin / Chief Admin only (Finance owns claims, not
// progress). A progress entry NEVER changes money — see lib/structures.ts.
const READ = ["FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const entries = await listProgressEntries({
    companyId: q.get("companyId") || undefined,
    structureId: q.get("structureId") || undefined,
    componentId: q.get("componentId") || undefined,
    month: q.get("month") || undefined,
  });
  const structures = await Promise.all((await listStructures({ companyId: q.get("companyId") || undefined })).map(async (s) => {
    const p = await structureProgress(s.id);
    return { ...s, status: p.status, status_label: p.statusLabel, components: p.components };
  }));
  return json({
    progress: entries,
    totals: {
      entries: entries.length,
      notStarted: entries.filter((e) => e.status === "NOT_STARTED").length,
      partiallyComplete: entries.filter((e) => e.status === "PARTIALLY_COMPLETE").length,
      complete: entries.filter((e) => e.status === "COMPLETE").length,
    },
    structures,
    workComponents: await listWorkComponents(),
    statuses: (["NOT_STARTED", "PARTIALLY_COMPLETE", "COMPLETE"] as ProgressStatus[]).map((s) => ({
      value: s, label: PROGRESS_STATUS_LABELS[s],
    })),
    companies: await getDb().prepare("SELECT id, name FROM companies ORDER BY name").all(),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = {
    structureId: String(body.structureId || ""),
    componentId: body.componentId ? String(body.componentId) : null,
    progressDate: String(body.progressDate || ""),
    status: String(body.status || "") as ProgressStatus,
    note: body.note ? String(body.note) : null,
  };
  const err = await validateProgressInput(input);
  if (err) return error(err, 400);
  const entry = await insertProgressEntry(input, auth.user.id);
  const where = entry.component_label ? `${entry.structure_reference} → ${entry.component_label}` : (entry.structure_reference ?? "structure");
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "StructureProgress", recordId: entry.id,
    summary: `Progress for ${where}: ${entry.status_label} on ${entry.progress_date}`,
    newValue: { structureId: input.structureId, componentId: input.componentId, status: input.status, progressDate: input.progressDate },
  });
  return json({ progress: entry }, 201);
}
