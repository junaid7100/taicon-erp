import { getDb, cuid, nowIso } from "@/lib/db";
import { requireAuth, json, error } from "@/lib/api";
import { getStorage, assertUploadAllowed, storageKeyFor } from "@/lib/storage";
import { writeAudit } from "@/lib/audit";
import { Readable } from "node:stream";

// Upload an attachment. Bytes are streamed to the storage provider; only
// metadata is stored in the DB. Deduplication by SHA-256: an identical file
// for the same owner is not stored twice.
export async function POST(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const form = await req.formData().catch(() => null);
  const file = form?.get("file") as File | null;
  const ownerType = String(form?.get("ownerType") || "");
  const ownerId = String(form?.get("ownerId") || "");
  if (!file || !ownerType || !ownerId) return error("file, ownerType and ownerId are required", 400);
  try {
    assertUploadAllowed(file.type, file.size);
  } catch (e) {
    return error(e instanceof Error ? e.message : "File not allowed", 400);
  }
  const id = cuid();
  const key = storageKeyFor(ownerType, ownerId, id, file.name);
  // File.stream() is a web ReadableStream — convert to a Node stream so the
  // provider can pipe it to disk without loading it into memory.
  const nodeStream = Readable.fromWeb(file.stream() as never);
  const stored = await getStorage().put(nodeStream, key);
  const existing = await getDb().prepare("SELECT id FROM file_assets WHERE sha256=? AND owner_type=? AND owner_id=?").get(stored.sha256, ownerType, ownerId) as { id: string } | undefined;
  if (existing) {
    await getStorage().delete(key);
    return json({ file: { id: existing.id, deduplicated: true } });
  }
  await getDb()
    .prepare("INSERT INTO file_assets (id, owner_type, owner_id, original_name, mime_type, size_bytes, sha256, storage_key, uploaded_by_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, ownerType, ownerId, file.name, file.type, stored.sizeBytes, stored.sha256, key, auth.user.id, nowIso());
  await writeAudit({ actor: auth.user, action: "CREATE", recordType: "FileAsset", recordId: id, summary: `Uploaded ${file.name} (${stored.sizeBytes} bytes) for ${ownerType} ${ownerId}` });
  return json({ file: { id, originalName: file.name, sizeBytes: stored.sizeBytes, sha256: stored.sha256 } }, 201);
}

export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const ownerType = q.get("ownerType");
  const ownerId = q.get("ownerId");
  if (!ownerType || !ownerId) return error("ownerType and ownerId are required", 400);
  const rows = await getDb()
    .prepare("SELECT id, original_name, mime_type, size_bytes, sha256, created_at FROM file_assets WHERE owner_type=? AND owner_id=? ORDER BY created_at DESC")
    .all(ownerType, ownerId) as Record<string, unknown>[];
  return json({ files: rows });
}
