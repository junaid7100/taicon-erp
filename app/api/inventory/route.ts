import { requireRoles, json } from "@/lib/api";
import { stockRegister } from "@/lib/inventory";

// Stock register — spec §12: Balance = Received − Issued + Returned
// (Good) + Adjustments, per store/item/variant. Reads: any signed-in
// role (HR and Finance read the registers, spec §3).
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const rows = await stockRegister({
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
    itemId: q.get("itemId") || undefined,
    lowStockOnly: q.get("lowStockOnly") === "1",
  });
  return json({
    stock: rows,
    totals: {
      rows: rows.length,
      lowStock: rows.filter((r) => r.low_stock).length,
      received: rows.reduce((s, r) => s + r.received, 0),
      issued: rows.reduce((s, r) => s + r.issued, 0),
      returnedGood: rows.reduce((s, r) => s + r.returnedGood, 0),
      returnedDamaged: rows.reduce((s, r) => s + r.returnedDamaged, 0),
      adjustments: rows.reduce((s, r) => s + r.adjustments, 0),
      balance: rows.reduce((s, r) => s + r.balance, 0),
    },
  });
}
