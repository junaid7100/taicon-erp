import { getDb, cuid, nowIso } from "@/lib/db";
import { requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { hashPassword, generateTemporaryPassword } from "@/lib/auth";

// Users are Chief Admin only. The spec fixes the ERP at exactly 4 accounts,
// so creating a 5th active user is refused here.
export async function GET() {
  const auth = await requirePerm("manageUsers");
  if ("response" in auth) return auth.response;
  const rows = await getDb()
    .prepare("SELECT id, full_name, username, role, status, password_status, created_at FROM users ORDER BY created_at")
    .all() as Record<string, unknown>[];
  return json({ users: rows });
}

export async function POST(req: Request) {
  const auth = await requirePerm("manageUsers");
  if ("response" in auth) return auth.response;
  const active = ((await getDb().prepare("SELECT COUNT(*) AS n FROM users WHERE status='ACTIVE'").get()) as { n: number }).n;
  if (active >= 4) return error("The ERP is fixed at exactly 4 user accounts (spec §3)", 409);
  const body = await req.json().catch(() => ({}));
  if (!body.fullName || !body.username || !body.role) return error("Full name, username and role are required", 400);
  if (!/^[a-z0-9._-]{2,50}$/.test(String(body.username))) return error("Username: 2–50 characters, a-z, 0-9, ., _, -", 400);
  const tempPassword = generateTemporaryPassword();
  const id = cuid();
  const now = nowIso();
  try {
    await getDb()
      .prepare("INSERT INTO users (id, full_name, username, password_hash, role, status, password_status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'TEMPORARY', ?, ?)")
      .run(id, body.fullName, body.username, await hashPassword(tempPassword), body.role, now, now);
  } catch {
    return error("That username already exists", 409);
  }
  await writeAudit({ actor: auth.user, action: "USER_CREATE", recordType: "User", recordId: id, summary: `Created user ${body.username} (${body.role})` });
  // The temporary password is shown once to the Chief Admin who created the
  // account — it is never stored in plain text.
  return json({ user: { id }, temporaryPassword: tempPassword }, 201);
}
