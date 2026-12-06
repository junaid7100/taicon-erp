import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listIssues, getIssue, validateIssueInput, checkEarlyIssue, insertIssue,
  stockBalance, listStores, listItems, listVariants, defaultEarlyIssueDeductionTypeId,
  type IssueInput,
} from "@/lib/inventory";

// Issues — spec §12: employee, store, item (+ variant), quantity, remarks.
// Issuing before the item's re-issue interval triggers an early-issue
// prompt; the issue can still proceed with approval, and the early issue
// can be linked to a payroll deduction (Chunk 2).
// Reads: any signed-in role. Create: Admin / Chief Admin only.
const READ = ["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["ADMIN", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const issues = await listIssues({
    companyId: q.get("companyId") || undefined,
    storeId: q.get("storeId") || undefined,
    itemId: q.get("itemId") || undefined,
    employeeId: q.get("employeeId") || undefined,
    month: q.get("month") || undefined,
  });
  const items = await Promise.all((await listItems({ includeInactive: true })).map(async (it) => ({ ...it, variants: await listVariants(it.id, true) })));
  const employees = await getDb()
    .prepare("SELECT id, employee_code, full_name FROM employees WHERE status != 'EXIT' ORDER BY employee_code")
    .all() as { id: string; employee_code: string; full_name: string }[];
  const deductionTypes = await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'DEDUCTION_TYPE' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
  return json({
    issues,
    totals: { issues: issues.length, quantity: issues.reduce((s, i) => s + i.quantity, 0), early: issues.filter((i) => i.early_issue).length },
    stores: await listStores({ includeInactive: true }),
    items,
    employees,
    deductionTypes,
    defaultEarlyIssueDeductionTypeId: await defaultEarlyIssueDeductionTypeId(),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input: IssueInput = {
    employeeId: String(body.employeeId || ""),
    storeId: String(body.storeId || ""),
    itemId: String(body.itemId || ""),
    variantId: body.variantId ? String(body.variantId) : null,
    issueDate: String(body.issueDate || body.date || ""),
    quantity: Number(body.quantity),
    remarks: body.remarks ? String(body.remarks) : null,
    approved: body.approved === true,
    approvalNote: body.approvalNote ? String(body.approvalNote) : null,
    deductionAmount:
      body.deductionAmount === undefined || body.deductionAmount === null || body.deductionAmount === ""
        ? null
        : Number(body.deductionAmount),
    deductionTypeId: body.deductionTypeId ? String(body.deductionTypeId) : null,
  };
  const err = await validateIssueInput(input);
  if (err) return error(err, 400);
  // Stock guard (Chunk 5 decision): an issue may not exceed the available
  // stock of that item/variant at that store.
  const bal = await stockBalance(input.storeId, input.itemId, input.variantId || null);
  if (input.quantity > bal.balance) {
    return error(`Only ${bal.balance} in stock at this store for this item/variant — cannot issue ${input.quantity}`, 400);
  }
  // Early-issue detection (spec §12): issuing before the re-issue
  // interval needs approval. Without it, the prompt is returned as a 400
  // carrying the early-issue facts, so the UI can ask and re-submit with
  // approved = true.
  const early = await checkEarlyIssue(input.employeeId, input.itemId, input.issueDate);
  if (early.early && !input.approved) {
    return json(
      {
        error: `Early issue: last issued ${early.lastIssueDate} — the re-issue interval is ${early.intervalDays} days, so the next issue is due ${early.earliestNextDate}. Confirm with approval to issue anyway.`,
        earlyIssue: early,
      },
      400
    );
  }
  if (input.deductionAmount && !early.early) {
    return error("A payroll deduction can only be linked to an early issue", 400);
  }
  const issue = await insertIssue(input, early, auth.user.id);
  if (issue.deduction_id) {
    await writeAudit({
      actor: auth.user, action: "CREATE", recordType: "EmployeeDeduction", recordId: issue.deduction_id,
      summary: `Recorded payroll deduction of SAR ${issue.deduction_amount} for early issue of ${issue.item_name} to ${issue.employee_name}`,
      newValue: { amount: issue.deduction_amount, issueId: issue.id },
    });
  }
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "InventoryIssue", recordId: issue.id,
    summary: `Issued ${issue.quantity} × ${issue.item_name}${issue.variant_label ? ` (${issue.variant_label})` : ""} to ${issue.employee_name} (${issue.employee_code})${issue.early_issue ? " — EARLY ISSUE (approved)" : ""}${issue.deduction_id ? ` — payroll deduction SAR ${issue.deduction_amount}` : ""}`,
    newValue: { quantity: issue.quantity, earlyIssue: issue.early_issue, deductionId: issue.deduction_id },
  });
  return json({ issue, earlyIssue: early }, 201);
}
