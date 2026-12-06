// Prisma Client (Prisma 7) — driver-adapter construction.
// Prisma 7 requires a driver adapter: `new PrismaClient()` with no options
// throws "PrismaClient was instantiated without any options. A driver
// adapter is required to connect to your database."
//
// Local (Chunk 0): SQLite file via @prisma/adapter-better-sqlite3.
//   DATABASE_URL="file:./data/taicon.db" (see .env.example)
//   The URL is the SAME file the node:sqlite runtime (lib/db.ts) uses, so
//   the Prisma client and the running app read the same database.
//   Timestamp format: the adapter's default (ISO 8601) is used. The
//   node:sqlite runtime stores timestamps as ISO strings too, so the two
//   layers agree on DateTime values.
//
// Postgres switch later: install @prisma/adapter-pg, change the provider
// in prisma/schema.prisma to "postgresql", and construct the client with
// PrismaPg instead (see the error thrown below for postgres:// URLs).
//
// NOTE: the runtime (API routes, lib/db.ts) still uses node:sqlite and
// does NOT import this module yet. This client is for future chunks and
// for the Prisma smoke test (scripts/prisma-smoke.ts). Nothing in the
// running app depends on it, so the local server is unaffected.
import { PrismaClient } from "@prisma/client";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";

const url = process.env.DATABASE_URL ?? "file:./data/taicon.db";

if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
  throw new Error(
    "lib/prisma.ts is wired for SQLite only. For PostgreSQL, install " +
      "@prisma/adapter-pg and construct PrismaClient with PrismaPg, " +
      "and change the provider in prisma/schema.prisma to \"postgresql\".",
  );
}

const adapter = new PrismaBetterSqlite3({ url });

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const prisma =
  globalForPrisma.prisma ?? new PrismaClient({ adapter });

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
