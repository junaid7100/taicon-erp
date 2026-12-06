// File storage (Chunk 0, S3 provider added in Chunk 13) — see 00-BUILD-PLAN.md
// "File storage — for GBs".
// Files NEVER live in the database: only metadata (FileAsset) is stored there.
// All file access goes through this one interface, so swapping the local-disk
// provider for S3-compatible object storage is a config-only change.
//
// Providers:
//   local (default) — disk under STORAGE_DIR (app/storage/ locally,
//     /tmp/taicon-storage on Vercel; ephemeral on serverless hosts).
//   s3 — any S3-compatible object store (Cloudflare R2 recommended — see
//     chunks/13-file-storage.md; Backblaze B2 works with the same code).
//     Enabled with STORAGE_PROVIDER=s3 plus S3_ENDPOINT, S3_BUCKET,
//     S3_REGION (default "auto" — what R2 wants), S3_ACCESS_KEY_ID and
//     S3_SECRET_ACCESS_KEY. With no STORAGE_PROVIDER set the app keeps
//     using local disk, exactly as before.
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
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3";
import { Upload } from "@aws-sdk/lib-storage";
import { getSignedUrl as sdkGetSignedUrl } from "@aws-sdk/s3-request-presigner";

export interface PutResult {
  storageKey: string;
  sizeBytes: number;
  sha256: string;
}

export interface PutOptions {
  /** MIME type stored with the object (downloaded Content-Type still comes from the DB row). */
  contentType?: string;
}

export interface StorageProvider {
  /** Stream bytes in; returns the storage key, size and SHA-256. Never loads the whole file into memory. */
  put(stream: Readable, key: string, opts?: PutOptions): Promise<PutResult>;
  /** Stream bytes out. Throws if the object does not exist. */
  getStream(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
  /** Time-limited direct download link (S3 only; the local provider has no equivalent). */
  getSignedUrl?(key: string, expiresInSeconds?: number): Promise<string>;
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

/** Keys are relative paths under the provider root/bucket — never absolute, never escaping. */
function assertSafeKey(key: string) {
  if (!key || key.startsWith("/") || key.includes("\\") || key.split("/").includes("..")) {
    throw new Error(`Invalid storage key: ${key}`);
  }
}

export class LocalStorageProvider implements StorageProvider {
  readonly root: string;

  constructor(root?: string) {
    // STORAGE_DIR may be absolute (e.g. /tmp/… on serverless
    // hosts, where the app directory is read-only) or relative to the app.
    const dir = root || process.env.STORAGE_DIR || "storage";
    this.root = isAbsolute(dir) ? dir : join(process.cwd(), dir);
    mkdirSync(this.root, { recursive: true });
  }

  private resolve(key: string): string {
    // Guard against path traversal: the resolved path must stay under root.
    assertSafeKey(key);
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

  async getStream(key: string): Promise<Readable> {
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

export interface S3StorageOptions {
  endpoint: string;
  region?: string;
  bucket: string;
  accessKeyId?: string;
  secretAccessKey?: string;
  /** Path-style URLs (s3rver / MinIO). R2 and B2 use virtual-host style (false). */
  forcePathStyle?: boolean;
  /** Injected client (tests only) — skips building a client from credentials. */
  client?: S3Client;
}

/** S3-compatible object storage (Cloudflare R2, Backblaze B2, MinIO, AWS S3). */
export class S3StorageProvider implements StorageProvider {
  readonly bucket: string;
  private readonly client: S3Client;

  constructor(opts: S3StorageOptions) {
    if (!opts.endpoint) throw new Error("S3 provider needs S3_ENDPOINT");
    if (!opts.bucket) throw new Error("S3 provider needs S3_BUCKET");
    this.bucket = opts.bucket;
    this.client =
      opts.client ||
      new S3Client({
        endpoint: opts.endpoint,
        region: opts.region || "auto",
        credentials:
          opts.accessKeyId && opts.secretAccessKey
            ? { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey }
            : undefined,
        forcePathStyle: opts.forcePathStyle ?? false,
      });
  }

  async put(stream: Readable, key: string, opts?: PutOptions): Promise<PutResult> {
    assertSafeKey(key);
    const hash = createHash("sha256");
    let sizeBytes = 0;
    // Tee the stream: bytes flow to the upload while the hash/size are
    // computed on the fly — the file is never buffered in memory.
    // lib-storage Upload handles multipart for large streams automatically.
    const tee = new Transform({
      transform(chunk, _enc, cb) {
        hash.update(chunk);
        sizeBytes += chunk.length;
        cb(null, chunk);
      },
    });
    const upload = new Upload({
      client: this.client,
      params: {
        Bucket: this.bucket,
        Key: key,
        Body: stream.pipe(tee),
        ContentType: opts?.contentType,
      },
    });
    await upload.done();
    return { storageKey: key, sizeBytes, sha256: hash.digest("hex") };
  }

  async getStream(key: string): Promise<Readable> {
    assertSafeKey(key);
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    if (!out.Body) throw new Error(`Empty object in storage: ${key}`);
    return out.Body as Readable;
  }

  async delete(key: string): Promise<void> {
    assertSafeKey(key);
    // Deleting a key that does not exist is a no-op in S3 — same as local.
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async exists(key: string): Promise<boolean> {
    assertSafeKey(key);
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (e) {
      const err = e as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (err.name === "NotFound" || err.$metadata?.httpStatusCode === 404) return false;
      throw e;
    }
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string> {
    assertSafeKey(key);
    return sdkGetSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { expiresIn: expiresInSeconds },
    );
  }
}

export function createS3ProviderFromEnv(): S3StorageProvider {
  const missing = ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"].filter(
    (k) => !process.env[k],
  );
  if (missing.length > 0) {
    throw new Error(
      `STORAGE_PROVIDER=s3 needs these environment variables: ${missing.join(", ")} ` +
        `(see chunks/13-file-storage.md for how to get them)`,
    );
  }
  return new S3StorageProvider({
    endpoint: process.env.S3_ENDPOINT as string,
    region: process.env.S3_REGION || "auto",
    bucket: process.env.S3_BUCKET as string,
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === "true" || process.env.S3_FORCE_PATH_STYLE === "1",
  });
}

let provider: StorageProvider | null = null;

/** Single place that decides which provider is used. Config-only swap. */
export function getStorage(): StorageProvider {
  if (!provider) {
    const which = (process.env.STORAGE_PROVIDER || "local").trim().toLowerCase();
    if (which === "s3") provider = createS3ProviderFromEnv();
    else if (which === "local") provider = new LocalStorageProvider();
    else throw new Error(`Unknown STORAGE_PROVIDER "${which}" (expected "local" or "s3")`);
  }
  return provider;
}

/** Test-only: drop the cached provider so a test can change STORAGE_PROVIDER and re-select. */
export function resetStorageProvider(): void {
  provider = null;
}
