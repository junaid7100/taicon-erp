import { requireAuth, json } from "@/lib/api";
import { dashboardForRole } from "@/lib/dashboard";

// Dashboard API (Chunk 8, spec §15) — one dashboard API, role-aware.
// Returns ONLY the sections the caller's role may see (server-side
// filtering in lib/dashboard.ts): HR sees HR sections, Finance sees
// Finance sections, Admin sees Admin sections, Chief Admin sees all of
// them plus the Chief Admin sections. The legacy Chunk 0 `kpis` array
// (Chief Admin-oriented, hardcoded SAR 0 until Chunk 7) is gone — the
// sections carry the real figures now. `counts` and `recentActivity`
// are kept: the audit trail and the approvals count are visible to all
// roles in the navigation, so they are not role-sensitive data.
export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const data = await dashboardForRole(auth.user.role, {
    name: auth.user.fullName,
    username: auth.user.username,
  });
  return json(data);
}
