import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import {
  listClaims, listStructures, listWorkComponents, structureProgress,
  validateClaimInput, insertClaim, claimTotalFor, round2,
} from "@/lib/structures";

// Claims received — spec §13. CORE RULE: a claim is payment actually
// received for completed work. It creates PROJECT REVENUE but does NOT
// change physical progress — recording a claim never writes a progress
// entry (see lib/structures.ts). Reads: Admin / Finance / Chief Admin.
// Recording a claim: Finance / Chief Admin only (Admin may not write
// money; HR has no structures access).
const READ = ["FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const claims = await listClaims({
    companyId: q.get("companyId") || undefined,
    structureId: q.get("structureId") || undefined,
    componentId: q.get("componentId") || undefined,
    month: q.get("month") || undefined,
  });
  const structures = await Promise.all((await listStructures({ companyId: q.get("companyId") || undefined })).map(async (s) => {
    const p = await structureProgress(s.id);
    return {
      ...s,
      status: p.status,
      status_label: p.statusLabel,
      components: p.components,
      claimed_total: await claimTotalFor(s.id, null),
    };
  }));
  return json({
    claims,
    totals: {
      claims: claims.length,
      totalAmount: round2(claims.reduce((sum, c) => sum + c.amount, 0)),
      structuresPaid: new Set(claims.map((c) => c.structure_id)).size,
    },
    structures,
    workComponents: await listWorkComponents(),
    companies: await getDb().prepare("SELECT id, name FROM companies ORDER BY name").all(),
  });
}

export async function POST(req: Request) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const body = await req.json().catch(() => ({}));
  const input = {
    structureId: String(body.structureId || ""),
    componentId: body.componentId ? String(body.componentId) : null,
    claimDate: String(body.claimDate || ""),
    amount: Number(body.amount),
    description: body.description ? String(body.description) : null,
    reference: body.reference ? String(body.reference) : null,
    attachmentFileId: body.attachmentFileId ? String(body.attachmentFileId) : null,
  };
  const err = await validateClaimInput(input);
  if (err) return error(err, 400);
  const claim = await insertClaim(input, auth.user.id);
  const where = claim.component_label
    ? `${claim.structure_reference} → ${claim.component_label}`
    : (claim.structure_reference ?? "structure");
  await writeAudit({
    actor: auth.user, action: "CREATE", recordType: "StructureClaim", recordId: claim.id,
    summary: `Recorded claim of SAR ${claim.amount.toLocaleString("en-US")} received for ${where} on ${claim.claim_date} — payment received, progress unchanged`,
    newValue: { structureId: input.structureId, componentId: input.componentId, amount: input.amount, claimDate: input.claimDate },
  });
  return json({ claim }, 201);
}
