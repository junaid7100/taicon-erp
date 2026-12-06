import { getDb } from "@/lib/db";
import { verifyPassword, signSession, setSessionCookie } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { json, error } from "@/lib/api";

export async function POST(req: Request) {
  const { username, password } = await req.json().catch(() => ({}));
  if (!username || !password) return error("Username and password are required", 400);
  const row = await getDb()
    .prepare("SELECT * FROM users WHERE username = ?")
    .get(String(username).trim()) as
    | { id: string; full_name: string; username: string; password_hash: string; role: string; status: string; password_status: string }
    | undefined;
  if (!row || row.status !== "ACTIVE") return error("Invalid username or password", 401);
  const ok = await verifyPassword(String(password), row.password_hash);
  if (!ok) return error("Invalid username or password", 401);
  const user = { id: row.id, fullName: row.full_name, username: row.username, role: row.role as never };
  await setSessionCookie(signSession(user));
  await writeAudit({ actor: user, action: "LOGIN", recordType: "User", recordId: user.id, summary: `${user.fullName} signed in` });
  return json({ user: { ...user, passwordStatus: row.password_status } });
}
