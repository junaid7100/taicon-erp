import { requireRoles, json, error } from "@/lib/api";
import { getReturn } from "@/lib/inventory";

const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const ret = await getReturn(id);
  if (!ret) return error("Return not found", 404);
  return json({ return: ret });
}
