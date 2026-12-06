import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const page = Math.max(1, Number(q.get("page") || 1));
  const perPage = 50;
  const conditions: string[] = [];
  const params: (string | number | null)[] = [];
  const add = (sql: string, v: string | null) => { conditions.push(sql); params.push(v); };
  if (q.get("actor")) add("actor_username = ?", q.get("actor"));
  if (q.get("action")) add("action = ?", q.get("action"));
  if (q.get("recordType")) add("record_type = ?", q.get("recordType"));
  if (q.get("recordId")) add("record_id = ?", q.get("recordId"));
  if (q.get("from")) add("date(created_at) >= date(?)", q.get("from"));
  if (q.get("to")) add("date(created_at) <= date(?)", q.get("to"));
  const where = conditions.length ? "WHERE " + conditions.join(" AND ") : "";
  const total = ((await getDb().prepare(`SELECT COUNT(*) AS n FROM audit_events ${where}`).get(...params)) as { n: number }).n;
  const rows = await getDb()
    .prepare(`SELECT * FROM audit_events ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
    // FIX 2026-12-06 (real-data test, Postgres): was `rowid DESC` — SQLite
    // has an implicit rowid, Postgres does not, so GET /api/audit 500'd
    // (error 42703) on Postgres while audit writes still worked.
    .all(...params, perPage, (page - 1) * perPage) as Record<string, unknown>[];
  const actors = await getDb().prepare("SELECT DISTINCT actor_username FROM audit_events WHERE actor_username IS NOT NULL ORDER BY actor_username").all() as { actor_username: string }[];
  return json({ events: rows, total, page, pages: Math.max(1, Math.ceil(total / perPage)), perPage, actors: actors.map((a) => a.actor_username) });
}
