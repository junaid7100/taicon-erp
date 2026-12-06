// Prisma Client (Prisma 7) — driver-adapter construction.
// Prisma 7 requires a driver adapter: `new PrismaClient()` with no options
// throws "PrismaClient was instantiated without any options. A driver
// adapter is required to connect to your database."
//
// Engine selection by database URL (Chunk 11, 6 Dec 2026; Neon vars added
// Chunk 12): the Neon Vercel integration's variables take precedence, then
// DATABASE_URL, then the local SQLite file.
// - postgres:// / postgresql:// -> @prisma/adapter-pg (PrismaPg + pg Pool)
// - file:...                   -> @prisma/adapter-better-sqlite3
//   (local fallback; the Vercel deploy now reads the NEON_* vars instead)
//
// NOTE: the running app's API routes use lib/db.ts (the dual-engine
// query layer), not this client. This client is for the Prisma smoke test
// (scripts/prisma-smoke.ts) and for future chunks. Nothing in the running
// app depends on it, so the local server is unaffected by it.
import { PrismaClient } from "@prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const url =
  process.env.NEON_POSTGRES_PRISMA_URL ??
  process.env.NEON_POSTGRES_URL ??
  process.env.DATABASE_URL ??
  "file:./data/taicon.db";

const isPostgres = url.startsWith("postgres://") || url.startsWith("postgresql://");

const adapter = isPostgres
  ? new PrismaPg(new Pool({ connectionString: url }))
  : new PrismaBetterSqlite3({ url });

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
