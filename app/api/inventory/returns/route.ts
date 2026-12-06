import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listReturns, getReturn, validateReturnInput, insertReturn, holdingFor,
  listStores, listItems, listVariants, type ReturnInput,
} from "@/lib/inventory";

// Returns — spec §12: employee, store, item (+ variant), quantity,
// condition Good/Damaged, remarks. A Good return restocks; a Damaged
// return stays visible but is NOT available for re-issue. Both reduce the
// employee's holdings.
// Reads: any signed-in role. Create: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const returns = await listReturns({
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
    itemId: q.get("itemId") || undefined,
    employeeId: q.get("employeeId") || undefined,
    condition: q.get("condition") || undefined,
    month: q.get("month") || undefined,
  });
  const items = await Promise.all((await listItems({ includeInactive: true })).map(async (it) => ({ ...it, variants: await listVariants(it.id, true) })));
  const employees = await getDb()
    .prepare("SELECT id, employee_code, full_name FROM employees WHERE status != 'EXIT' ORDER BY employee_code")
    .all() as { id: string; employee_code: string; full_name: string }[];
  return json({
    returns,
    totals: {
      returns: returns.length,
      good: returns.filter((r) => r.condition === "GOOD").length,
      damaged: returns.filter((r) => r.condition === "DAMAGED").length,
      quantity: returns.reduce((s, r) => s + r.quantity, 0),
    },
    stores: await listStores({ includeInactive: true }),
    items,
    employees,
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input: ReturnInput = {
    employeeId: String(body.employeeId || ""),
    storeId: String(body.storeId || ""),
    itemId: String(body.itemId || ""),
    variantId: body.variantId ? String(body.variantId) : null,
    returnDate: String(body.returnDate || body.date || ""),
    quantity: Number(body.quantity),
    condition: String(body.condition || "").toUpperCase() === "DAMAGED" ? "DAMAGED" : "GOOD",
    remarks: body.remarks ? String(body.remarks) : null,
  };
  const err = await validateReturnInput(input);
  if (err) return error(err, 400);
  // Holdings guard (Chunk 5 decision): a return may not exceed what the
  // employee currently holds of that item/variant.
  const held = await holdingFor(input.employeeId, input.itemId, input.variantId || null);
  if (input.quantity > held) {
    return error(`This employee holds only ${held} of this item/variant — cannot return ${input.quantity}`, 400);
  }
  const ret = await insertReturn(input, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryReturn", recordId: ret.id,
    summary: `Returned ${ret.quantity} × ${ret.item_name}${ret.variant_label ? ` (${ret.variant_label})` : ""} from ${ret.employee_name} (${ret.employee_code}) — ${ret.condition === "GOOD" ? "Good, restocked" : "Damaged, not restocked"}`,
    newValue: { quantity: ret.quantity, condition: ret.condition },
  });
  return json({ return: ret }, 201);
}
