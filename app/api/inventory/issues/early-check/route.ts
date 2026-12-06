import { requireRoles, json, error } from "@/lib/api";
import { checkEarlyIssue, getItem, isValidDate } from "@/lib/inventory";

// Early-issue check — spec §12: given an employee, an item and a date,
// say whether the issue would be early (before the re-issue interval),
// and when the next issue is due. The issue form calls this before
// submitting, so the prompt can show before the issue is recorded.
// Reads: any signed-in role.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const employeeId = q.get("employeeId") || "";
  const itemId = q.get("itemId") || "";
  const date = q.get("date") || "";
  if (!employeeId || !itemId) return error("employeeId and itemId are required", 400);
  if (!isValidDate(date)) return error("date must be YYYY-MM-DD", 400);
  const item = await getItem(itemId);
  if (!item) return error("Item not found", 404);
  return json({ earlyIssue: await checkEarlyIssue(employeeId, itemId, date), itemName: item.name });
}
