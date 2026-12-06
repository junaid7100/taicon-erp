import { requireRoles, json, error } from "@/lib/api";
import { getVendor, vendorAccount, isValidMonth } from "@/lib/equipment";

// Vendor account for one month — spec §10.3:
//   Payable = Gross rent − Deductions applied − Prior advances.
//   Balance = Payable − Paid.
// Admin / Finance / Chief Admin.
const ROLES = ["ADMIN", "FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const vendor = await getVendor(id);
  if (!vendor) return error("Vendor not found", 404);
  const q = new URL(req.url).searchParams;
  const month = q.get("month") || new Date().toISOString().slice(0, 7);
  if (!isValidMonth(month)) return error("month must be YYYY-MM", 400);
  return json({ account: await vendorAccount(id, month) });
}
