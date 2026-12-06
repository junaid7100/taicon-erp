import { requireRoles, json, error } from "@/lib/api";
import { getIssue } from "@/lib/inventory";

const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const issue = await getIssue(id);
  if (!issue) return error("Issue not found", 404);
  return json({ issue });
}
