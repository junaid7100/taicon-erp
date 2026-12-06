import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

// Occupation → required-document rules — spec §5.2 (configurable
// placeholder; TAICON confirms the final list). HR and Chief Admin edit
// the rules; every role can read them. Medical Certificate is required
// for every occupation; the spec's per-occupation examples (NEBOSH,
// Work-at-Height TUV, Driving Licence, …) are seeded in lib/seed.ts.
const WRITE_ROLES = ["HR", "CHIEF_ADMIN"] as const;

export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const rows = await getDb()
    .prepare(
      `SELECT r.id, r.occupation_id, o.label AS occupation, r.document_type_id, t.label AS document_type,
              r.required, r.notes, r.created_at
       FROM occupation_requirements r
       JOIN master_list_values o ON o.id = r.occupation_id
       JOIN master_list_values t ON t.id = r.document_type_id
       ORDER BY o.label, t.label`
    )
    .all() as Record<string, unknown>[];
  const occupations = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'OCCUPATION' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  const documentTypes = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'DOCUMENT_TYPE' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  return json({ requirements: rows, occupations, documentTypes });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE_ROLES]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const occ = await getDb().prepare("SELECT id, label FROM master_list_values WHERE id = ? AND type = 'OCCUPATION' AND is_active = 1").get(body.occupationId) as { id: string; label: string } | undefined;
  if (!occ) return error("Occupation must be an active occupation", 400);
  const type = await getDb().prepare("SELECT id, label FROM master_list_values WHERE id = ? AND type = 'DOCUMENT_TYPE' AND is_active = 1").get(body.documentTypeId) as { id: string; label: string } | undefined;
  if (!type) return error("Document type must be an active document type", 400);
  const id = cuid();
  try {
    await getDb()
      .prepare("INSERT INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(id, body.occupationId, body.documentTypeId, body.required === false ? 0 : 1, body.notes?.trim() || null, nowIso());
  } catch {
    return error("That occupation already has a rule for this document type", 409);
  }
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "OccupationRequirement", recordId: id, summary: `Required ${type.label} for occupation ${occ.label}`, newValue: body });
  return json({ requirement: { id } }, 201);
}
