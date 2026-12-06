import { requireRoles, json, error } from "@/lib/api";
import { getTimesheetSnapshot, computeTimesheet } from "@/lib/equipment";

// One generated timesheet snapshot, plus the live computation for the
// same equipment + month so a correction after generation is visible.
const READ_ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ_ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const snapshot = await getTimesheetSnapshot(id);
  if (!snapshot) return error("Timesheet not found", 404);
  const live = await computeTimesheet(snapshot.equipmentId, snapshot.month);
  return json({ timesheet: snapshot, live });
}
