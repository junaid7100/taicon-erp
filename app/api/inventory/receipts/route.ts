import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listReceipts, getReceipt, validateReceiptInput, insertReceipt, listStores,
  listItems, listVariants, type ReceiptInput,
} from "@/lib/inventory";
import type { TaxType } from "@/lib/finance";

// Receipts — spec §12: a receipt increases stock AND is an expense
// immediately (spec example: SAR 5,000 PPE purchase = SAR 5,000 expense +
// stock increase). The receipt stores its purchase cost and creates one
// Chunk 3 expense row, linked by expense_id.
// Reads: any signed-in role. Create: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

async function activeValues(type: string) {
  return await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = ? AND is_active = 1 ORDER BY sort_order, label")
    .all(type) as { id: string; label: string }[];
}

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const receipts = await listReceipts({
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
    itemId: q.get("itemId") || undefined,
    month: q.get("month") || undefined,
  });
  const items = await Promise.all((await listItems({ includeInactive: true })).map(async (it) => ({ ...it, variants: await listVariants(it.id, true) })));
  return json({
    receipts,
    totals: {
      receipts: receipts.length,
      quantity: receipts.reduce((s, r) => s + r.quantity, 0),
      totalCost: receipts.reduce((s, r) => s + r.total_cost, 0),
    },
    stores: await listStores({ includeInactive: true }),
    items,
    expenseCategories: await activeValues("EXPENSE_CATEGORY"),
    paymentMethods: await activeValues("PAYMENT_METHOD"),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input: ReceiptInput = {
    storeId: String(body.storeId || ""),
    itemId: String(body.itemId || ""),
    variantId: body.variantId ? String(body.variantId) : null,
    receiptDate: String(body.receiptDate || body.date || ""),
    quantity: Number(body.quantity),
    unitCost: Number(body.unitCost),
    taxType: (String(body.taxType || "NON_VAT").toUpperCase() === "VAT" ? "VAT" : "NON_VAT") as TaxType,
    vatRate: body.vatRate === undefined || body.vatRate === null || body.vatRate === "" ? null : Number(body.vatRate),
    expenseCategoryId: String(body.expenseCategoryId || ""),
    paymentMethodId: String(body.paymentMethodId || ""),
    reference: body.reference ? String(body.reference) : null,
    remarks: body.remarks ? String(body.remarks) : null,
  };
  const err = await validateReceiptInput(input);
  if (err) return error(err, 400);
  const { receipt, expense } = await insertReceipt(input, auth.user.id);
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "Expense", recordId: expense.id,
    summary: `Recorded expense of SAR ${expense.total_amount} (Inventory purchase — ${receipt.item_name}${receipt.variant_label ? ` (${receipt.variant_label})` : ""} × ${receipt.quantity})`,
    newValue: { totalAmount: expense.total_amount, receiptId: receipt.id },
  });
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryReceipt", recordId: receipt.id,
    summary: `Received ${receipt.quantity} × ${receipt.item_name}${receipt.variant_label ? ` (${receipt.variant_label})` : ""} into ${receipt.store_name} — SAR ${receipt.total_cost} (expense ${expense.id})`,
    newValue: { quantity: receipt.quantity, unitCost: receipt.unit_cost, totalCost: receipt.total_cost, expenseId: expense.id },
  });
  return json({ receipt, expense }, 201);
}
