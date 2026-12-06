import { getDb, nowIso } from "@/lib/db";
import { requireAuth, requirePerm, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getDb().prepare("SELECT * FROM companies WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("Company not found", 404);
  return json({ company: row });
}

// Rename / status change. A company is never hard-deleted (spec §16 pattern:
// deactivate instead of delete, so history stays traceable).
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requirePerm("manageCompanies");
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  const old = await getDb().prepare("SELECT * FROM companies WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!old) return error("Company not found", 404);
  const next = {
    name: body.name ?? old.name,
    legal_name: body.legalName ?? old.legal_name,
    status: body.status ?? old.status,
    bank_info: body.bankInfo ?? old.bank_info,
    tax_info: body.taxInfo ?? old.tax_info,
    registration_info: body.registrationInfo ?? old.registration_info,
  };
  await getDb()
    .prepare("UPDATE companies SET name=?, legal_name=?, status=?, bank_info=?, tax_info=?, registration_info=?, updated_at=? WHERE id=?")
    .run(next.name, next.legal_name, next.status, next.bank_info, next.tax_info, next.registration_info, nowIso(), id);
  await writeAudit({ actor: auth.user, action: "UPDATE", recordType: "Company", recordId: id, summary: `Updated company ${next.name}`, oldValue: old, newValue: next });
  return json({ ok: true });
}
