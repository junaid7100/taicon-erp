import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";

// Monthly audit summary: events, actors, approvals, rejections, record types,
// daily volume and recent events — mirrors the live monthly audit page.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const month = new URL(req.url).searchParams.get("month") || new Date().toISOString().slice(0, 7); // YYYY-MM
  const like = `${month}%`;
  const db = getDb();
  const summary = await db.prepare(
    `SELECT COUNT(*) AS events,
            COUNT(DISTINCT actor_username) AS actors,
            SUM(CASE WHEN action='APPROVE' THEN 1 ELSE 0 END) AS approvals,
            SUM(CASE WHEN action='REJECT' THEN 1 ELSE 0 END) AS rejections,
            COUNT(DISTINCT record_type) AS recordTypes
     FROM audit_events WHERE substr(created_at,1,7) = ?`
  ).get(month) as Record<string, unknown>;
  const daily = await db.prepare(
    "SELECT substr(created_at,9,2) AS day, COUNT(*) AS n FROM audit_events WHERE substr(created_at,1,7)=? GROUP BY day ORDER BY day"
  ).all(month) as { day: string; n: number }[];
  const byActor = await db.prepare(
    `SELECT actor_name, COUNT(*) AS events,
            SUM(CASE WHEN action='APPROVE' THEN 1 ELSE 0 END) AS approvals,
            SUM(CASE WHEN action='REJECT' THEN 1 ELSE 0 END) AS rejections
     FROM audit_events WHERE substr(created_at,1,7)=? GROUP BY actor_name ORDER BY events DESC`
  ).all(month) as Record<string, unknown>[];
  const recent = await db.prepare(
    "SELECT * FROM audit_events WHERE substr(created_at,1,7)=? ORDER BY created_at DESC LIMIT 20"
  ).all(month) as Record<string, unknown>[];
  return json({ month, summary, daily, byActor, recent });
}
