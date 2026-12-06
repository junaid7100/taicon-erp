import { getDb } from "@/lib/db";
import { requireAuth, error } from "@/lib/api";
import { getStorage } from "@/lib/storage";
import { Readable } from "node:stream";

// Download streams the file from storage — never loads it into memory.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getDb().prepare("SELECT * FROM file_assets WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("File not found", 404);
  const stream = await getStorage().getStream(String(row.storage_key));
  const webStream = Readable.toWeb(stream) as ReadableStream;
  return new Response(webStream, {
    headers: {
      "Content-Type": String(row.mime_type),
      "Content-Disposition": `attachment; filename="${String(row.original_name).replace(/"/g, "")}"`,
      "Content-Length": String(row.size_bytes),
    },
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const { id } = await params;
  const row = await getDb().prepare("SELECT * FROM file_assets WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!row) return error("File not found", 404);
  await getStorage().delete(String(row.storage_key));
  await getDb().prepare("DELETE FROM file_assets WHERE id = ?").run(id);
  return new Response(null, { status: 204 });
}
