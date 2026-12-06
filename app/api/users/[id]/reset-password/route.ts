import { getDb, nowIso } from "@/lib/db";
import { requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { hashPassword, generateTemporaryPassword } from "@/lib/auth";

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("manageUsers");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (id === auth.user.id) return error("You cannot reset your own password from here", 400);
  const row = await getDb().prepare("SELECT username FROM users WHERE id = ?").get(id) as { username: string } | undefined;
  if (!row) return error("User not found", 404);
  const tempPassword = generateTemporaryPassword();
  await getDb()
    .prepare("UPDATE users SET password_hash=?, password_status='TEMPORARY', updated_at=? WHERE id=?")
    .run(await hashPassword(tempPassword), nowIso(), id);
  await writeAudit({ actor: auth.user, action: "PASSWORD_RESET", recordType: "User", recordId: id, summary: `Reset password for ${row.username} to temporary` });
  return json({ temporaryPassword: tempPassword });
}
