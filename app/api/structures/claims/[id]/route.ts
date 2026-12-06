import { getDb, nowIso } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { getClaim } from "@/lib/structures";

// One claim — spec §13. A claim is a dated money transaction: it is
// never edited or deleted. The ONLY change allowed after creation is
// linking the attachment file (uploaded through the Chunk 0 file API
// with owner type "StructureClaim" and this claim's id), exactly like an
// expense receipt file (Chunk 3). Reads: Admin / Finance / Chief Admin.
// Linking an attachment: Finance / Chief Admin only.
const READ = ["FINANCE", "ADMIN", "CHIEF_ADMIN"] as const;
const WRITE = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...READ]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const claim = await getClaim(id);
  if (!claim) return error("Claim not found", 404);
  const attachments = await getDb()
    .prepare("SELECT id, original_name, mime_type, size_bytes, created_at FROM file_assets WHERE owner_type = 'StructureClaim' AND owner_id = ? ORDER BY created_at DESC")
    .all(id) as Record<string, unknown>[];
  return json({ claim, attachments });
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRoles([...WRITE]);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const claim = await getClaim(id);
  if (!claim) return error("Claim not found", 404);
  const body = await req.json().catch(() => ({}));
  // Only the attachment link may change — amount, date, structure and
  // component are money facts and stay as recorded.
  if (body.attachmentFileId === undefined) {
    return error("Only attachmentFileId may be changed on a claim", 400);
  }
  const fileId = body.attachmentFileId ? String(body.attachmentFileId) : null;
  if (fileId) {
    const file = await getDb().prepare("SELECT id FROM file_assets WHERE id = ?").get(fileId) as { id: string } | undefined;
    if (!file) return error("Attachment file not found — upload it first through the file API", 400);
  }
  await getDb()
    .prepare("UPDATE structure_claims SET attachment_file_id = ?, updated_at = ? WHERE id = ?")
    .run(fileId, nowIso(), id);
  await writeAudit({
    actor: auth.user, action: "UPDATE", recordType: "StructureClaim", recordId: id,
    summary: `Linked an attachment to claim of SAR ${claim.amount.toLocaleString("en-US")} for ${claim.structure_reference ?? "structure"}`,
    oldValue: { attachmentFileId: claim.attachment_file_id },
    newValue: { attachmentFileId: fileId },
  });
  return json({ claim: await getClaim(id) });
}
