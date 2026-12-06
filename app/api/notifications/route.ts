import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";

export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const rows = await getDb()
    .prepare("SELECT * FROM notifications WHERE (user_id IS NULL OR user_id = ?) AND is_read = 0 ORDER BY created_at DESC LIMIT 20")
    .all(auth.user.id) as Record<string, unknown>[];
  return json({ notifications: rows, unread: rows.length });
}
