// Shared helpers for API routes (Chunk 0).
import { NextResponse } from "next/server";
import { getSessionUser, can } from "./auth";
import type { Role, SessionUser } from "./db";

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status });
}

export function error(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

/** Returns the session user, or an error response if not signed in. */
export async function requireAuth(): Promise<{ user: SessionUser } | { response: NextResponse }> {
  const user = await getSessionUser();
  if (!user) return { response: error("Not signed in", 401) };
  return { user };
}

export async function requireRoles(roles: Role[]): Promise<{ user: SessionUser } | { response: NextResponse }> {
  const auth = await requireAuth();
  if ("response" in auth) return auth;
  if (!roles.includes(auth.user.role)) return { response: error("Forbidden for your role", 403) };
  return auth;
}

export async function requirePerm(
  perm: "manageMasterData" | "manageUsers" | "decideApprovals" | "manageCompanies"
): Promise<{ user: SessionUser } | { response: NextResponse }> {
  const auth = await requireAuth();
  if ("response" in auth) return auth;
  if (!can(auth.user, perm)) return { response: error("Forbidden for your role", 403) };
  return auth;
}
