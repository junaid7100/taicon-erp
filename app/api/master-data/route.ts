import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

import { MASTER_TYPES } from "@/lib/master-data";

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const type = q.get("type");
  const includeInactive = q.get("includeInactive") === "1";
  const search = q.get("search") || "";
  if (type && !MASTER_TYPES.includes(type as never)) return error("Unknown master-data type", 400);
  let sql = "SELECT * FROM master_list_values WHERE 1=1";
  const params: string[] = [];
  if (type) { sql += " AND type = ?"; params.push(type); }
  if (!includeInactive) { sql += " AND is_active = 1"; }
  if (search) { sql += " AND label LIKE ?"; params.push(`%${search}%`); }
  sql += " ORDER BY type, sort_order, label";
  const rows = await getDb().prepare(sql).all(...params) as Record<string, unknown>[];
  return json({ values: rows, types: MASTER_TYPES });
}

// Add a value — Chief Admin only (spec §3: master-list governance is Chief Admin).
export async function POST(req: Request) {
  const auth = await requirePerm("manageMasterData");
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  if (!body.type || !body.label) return error("Type and label are required", 400);
  if (!MASTER_TYPES.includes(body.type)) return error("Unknown master-data type", 400);
  const id = cuid();
  const now = nowIso();
  try {
    await getDb()
      .prepare("INSERT INTO master_list_values (id, type, label, code, is_active, sort_order, weight, description, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 0, ?, ?, ?, ?)")
      .run(id, body.type, body.label.trim(), body.code ?? null, body.weight ?? null, body.description ?? null, now, now);
  } catch {
    return error("That label already exists in this list", 409);
  }
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "MasterListValue", recordId: id, summary: `Added ${body.type} value "${body.label}"`, newValue: body });
  return json({ value: { id } }, 201);
}
