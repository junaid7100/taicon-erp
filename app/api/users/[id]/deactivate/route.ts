import { getDb, nowIso } from "@/lib/db";
import { requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("manageUsers");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (id === auth.user.id) return error("You cannot deactivate your own account", 400);
  const row = await getDb().prepare("SELECT username, status FROM users WHERE id = ?").get(id) as { username: string; status: string } | undefined;
  if (!row) return error("User not found", 404);
  const next = row.status === "ACTIVE" ? "DEACTIVATED" : "ACTIVE";
  await getDb().prepare("UPDATE users SET status=?, updated_at=? WHERE id=?").run(next, nowIso(), id);
  await writeAudit({ actor: auth.user, action: next === "DEACTIVATED" ? "USER_DEACTIVATE" : "USER_ACTIVATE", recordType: "User", recordId: id, summary: `${next === "DEACTIVATED" ? "Deactivated" : "Reactivated"} user ${row.username}` });
  return json({ ok: true, status: next });
}
