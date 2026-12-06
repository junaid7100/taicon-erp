// Auth (Chunk 0): JWT in an httpOnly cookie, bcrypt passwords.
// Server-side role checks on EVERY API route — never UI-only hiding (spec §22).
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { cookies } from "next/headers";
import { getDb, type Role, type SessionUser } from "./db";

const COOKIE_NAME = "taicon_session";

function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error("JWT_SECRET is not set (see .env.example)");
  return s;
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 12);
}

export async function verifyPassword(
  plain: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function signSession(user: SessionUser): string {
  return jwt.sign(
    { sub: user.id, username: user.username, role: user.role, fullName: user.fullName },
    jwtSecret(),
    { expiresIn: (process.env.JWT_EXPIRES_IN || "12h") as jwt.SignOptions["expiresIn"] }
  );
}

export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(COOKIE_NAME)?.value;
  if (!token) return null;
  try {
    const payload = jwt.verify(token, jwtSecret()) as {
      sub: string;
      username: string;
      role: Role;
      fullName: string;
    };
    // Re-check the user still exists and is active — a deactivated user
    // loses access immediately, even with a valid token.
    const row = await getDb()
      .prepare("SELECT id, full_name, username, role, status FROM users WHERE id = ?")
      .get(payload.sub) as
      | { id: string; full_name: string; username: string; role: Role; status: string }
      | undefined;
    if (!row || row.status !== "ACTIVE") return null;
    return { id: row.id, fullName: row.full_name, username: row.username, role: row.role };
  } catch {
    return null;
  }
}

export async function setSessionCookie(token: string) {
  const store = await cookies();
  store.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 12 * 60 * 60,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.delete(COOKIE_NAME);
}

/** 12-character temporary password, as in the live Users page. */
export function generateTemporaryPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  let out = "";
  for (let i = 0; i < 12; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

export const ALL_ROLES: Role[] = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"];

/**
 * Role permissions (spec §3). Chief Admin: everything. The other roles get
 * read access to the registers they need for their work and write access
 * only inside their own module (enforced per-route in later chunks).
 * This is the Chunk 0 matrix — refine it in later chunks once the HR /
 * Finance / Admin logins have been observed against the live system.
 */
export const ROLE_CAN: Record<Role, { manageMasterData: boolean; manageUsers: boolean; decideApprovals: boolean; manageCompanies: boolean }> = {
  CHIEF_ADMIN: { manageMasterData: true, manageUsers: true, decideApprovals: true, manageCompanies: true },
  ADMIN: { manageMasterData: false, manageUsers: false, decideApprovals: false, manageCompanies: false },
  HR: { manageMasterData: false, manageUsers: false, decideApprovals: false, manageCompanies: false },
  FINANCE: { manageMasterData: false, manageUsers: false, decideApprovals: false, manageCompanies: false },
};

export function can(user: SessionUser, perm: keyof (typeof ROLE_CAN)[Role]): boolean {
  return ROLE_CAN[user.role][perm];
}
