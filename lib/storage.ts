// File storage (Chunk 0) — see 00-BUILD-PLAN.md "File storage — for GBs".
// Files NEVER live in the database: only metadata (FileAsset) is stored there.
// All file access goes through this one interface, so swapping the local-disk
// provider for S3-compatible object storage later is a config-only change.
import { createHash } from "node:crypto";
import {
  createReadStream,
  createWriteStream,
  existsSync,
  mkdirSync,
  unlinkSync,
} from "node:fs";
import { join, dirname, basename, isAbsolute } from "node:path";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import type { Readable } from "node:stream";

export interface PutResult {
  storageKey: string;
  sizeBytes: number;
  sha256: string;
}

export interface StorageProvider {
  /** Stream bytes in; returns the storage key, size and SHA-256. Never loads the whole file into memory. */
  put(stream: Readable, key: string): Promise<PutResult>;
  /** Stream bytes out. */
  getStream(key: string): Readable;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

const ALLOWED_MIME = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

// 100 MB per file by default locally; raise/lower via env. No executables, ever.
export const MAX_FILE_BYTES = Number(process.env.MAX_FILE_BYTES || 100 * 1024 * 1024);

export function assertUploadAllowed(mimeType: string, sizeBytes?: number) {
  if (!ALLOWED_MIME.has(mimeType)) {
    throw new Error(`File type not allowed: ${mimeType}`);
  }
  if (sizeBytes !== undefined && sizeBytes > MAX_FILE_BYTES) {
    throw new Error(`File exceeds the ${MAX_FILE_BYTES / 1024 / 1024} MB limit`);
  }
}

export function storageKeyFor(ownerType: string, ownerId: string, fileId: string, originalName: string): string {
  const safe = basename(originalName).replace(/[^A-Za-z0-9._-]/g, "_");
  return `${ownerType.toLowerCase()}/${ownerId}/${fileId}-${safe}`;
}

export class LocalStorageProvider implements StorageProvider {
  readonly root: string;

  constructor(root?: string) {
    // STORAGE_DIR may be absolute (e.g. /tmp/taicon-storage on serverless
    // hosts, where the app directory is read-only) or relative to the app.
    const dir = root || process.env.STORAGE_DIR || "storage";
    this.root = isAbsolute(dir) ? dir : join(process.cwd(), dir);
    mkdirSync(this.root, { recursive: true });
  }

  private resolve(key: string): string {
    // Guard against path traversal: the resolved path must stay under root.
    const resolved = join(this.root, key);
    if (!resolved.startsWith(this.root)) throw new Error("Invalid storage key");
    return resolved;
  }

  async put(stream: Readable, key: string): Promise<PutResult> {
    const path = this.resolve(key);
    mkdirSync(dirname(path), { recursive: true });
    const hash = createHash("sha256");
    let sizeBytes = 0;
    const tee = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        sizeBytes += chunk.length;
        cb(null, chunk);
      },
    });
    await pipeline(stream, tee, createWriteStream(path));
    return { storageKey: key, sizeBytes, sha256: hash.digest("hex") };
  }

  getStream(key: string): Readable {
    return createReadStream(this.resolve(key));
  }

  async delete(key: string): Promise<void> {
    const path = this.resolve(key);
    if (existsSync(path)) unlinkSync(path);
  }

  async exists(key: string): Promise<boolean> {
    return existsSync(this.resolve(key));
  }
}

let provider: StorageProvider | null = null;

/** Single place that decides which provider is used. Config-only swap later. */
export function getStorage(): StorageProvider {
  if (!provider) provider = new LocalStorageProvider();
  return provider;
}
