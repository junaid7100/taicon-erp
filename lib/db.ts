// Local database layer (Chunk 0).
// Uses Node 24's built-in node:sqlite (DatabaseSync).
// - Locally: ./data/taicon.db (default).
// - On serverless hosts (e.g. Vercel) the app directory is read-only, so set
//   DATA_DIR to a writable path, e.g. DATA_DIR=/tmp/taicon-data. The DB is
//   then per-instance and ephemeral — see the deploy notes in
//   chunks/00-foundation.md. A persistent deploy needs PostgreSQL.
// The DDL in lib/db/migrations/001.sql mirrors prisma/schema.prisma exactly,
// so the future PostgreSQL switch is a Prisma config change, not a redesign.
// Prisma's query-engine download is blocked in this environment (the egress
// proxy resets binaries.prisma.sh connections), so the runtime does not
// depend on the Prisma client yet — see chunks/00-foundation.md.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join, dirname, isAbsolute } from "node:path";
import { hashSync } from "bcryptjs";
import { MIGRATION_SQL } from "./db/migration-sql";
import { SEED_USERS, MASTER_DATA_SEED, seedHrTestData, seedPayrollData, seedFinanceData, seedEquipmentData, seedInventoryData, seedStructuresData, seedLedgerData } from "./seed-data";

export type Role = "HR" | "FINANCE" | "ADMIN" | "CHIEF_ADMIN";

export interface SessionUser {
  id: string;
  fullName: string;
  username: string;
  role: Role;
}

let db: DatabaseSync | null = null;

function resolveDataDir(): string {
  const dir = process.env.DATA_DIR;
  if (!dir) return join(process.cwd(), "data");
  return isAbsolute(dir) ? dir : join(process.cwd(), dir);
}

export function getDb(): DatabaseSync {
  if (db) return db;
  const dataDir = resolveDataDir();
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "taicon.db");
  db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  migrate(db);
  seedIfEmpty(db);
  return db;
}

function migrate(database: DatabaseSync) {
  database.exec(MIGRATION_SQL);
  // Seed the expiry-alert config (spec §5.3, confirmed 30 days, 6 Dec 2026).
  database
    .prepare(
      "INSERT OR IGNORE INTO config_values (key, value) VALUES ('EXPIRY_ALERT_DAYS', '30')"
    )
    .run();
}

/**
 * Auto-seed an empty database (TAICON + 4 users + master-data values).
 * Idempotent and a no-op once any user exists. This is what makes a fresh
 * serverless instance usable without a manual `npm run db:seed` step:
 * on Vercel each cold start creates a fresh /tmp DB, so the first request
 * seeds it. Set AUTO_SEED=0 to disable (e.g. if a real database is attached).
 * Locally this is also a no-op — the local DB is already seeded.
 */
function seedIfEmpty(database: DatabaseSync) {
  if (process.env.AUTO_SEED === "0") return;
  const row = database
    .prepare("SELECT COUNT(*) AS n FROM users")
    .get() as { n: number };
  if (row.n > 0) return;
  const now = nowIso();
  database
    .prepare(
      `INSERT OR IGNORE INTO companies (id, name, legal_name, status, created_at, updated_at)
       VALUES (?, 'TAICON', 'TAICON', 'ACTIVE', ?, ?)`
    )
    .run("c-taicon-company", now, now);
  for (const u of SEED_USERS) {
    const hash = hashSync(u.password, 12);
    database
      .prepare(
        `INSERT INTO users (id, full_name, username, password_hash, role, status, password_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'TEMPORARY', ?, ?)`
      )
      .run(u.id, u.fullName, u.username, hash, u.role, now, now);
  }
  for (const [type, labels] of Object.entries(MASTER_DATA_SEED)) {
    labels.forEach((label, i) => {
      database
        .prepare(
          `INSERT OR IGNORE INTO master_list_values (id, type, label, is_active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, 1, ?, ?, ?)`
        )
        .run(cuid(), type, label, i, now, now);
    });
  }
  const med = database
    .prepare(
      "SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label='Medical Certificate'"
    )
    .get() as { id: string } | undefined;
  if (med) {
    const occupations = database
      .prepare(
        "SELECT id FROM master_list_values WHERE type='OCCUPATION' AND is_active=1"
      )
      .all() as { id: string }[];
    for (const occ of occupations) {
      database
        .prepare(
          `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
           VALUES (?, ?, ?, 1, 'Spec §5.2 placeholder — confirm with TAICON', ?)`
        )
        .run(cuid(), occ.id, med.id, now);
    }
  }
  // Chunk 1 HR test data (spec §5.2 example rules + 2 test employees +
  // 6 test documents). Same shared helper as npm run db:seed — before
  // this fix the auto-seed stopped here, so the live site had 0 employees
  // and 0 documents while local had 2 + 6 (live test, 6 Dec 2026).
  seedHrTestData(database, now);
  // Chunk 2 base salaries for the 2 test employees (spec §6.2). Same
  // shared helper as npm run db:seed, so local and live seeds agree.
  seedPayrollData(database, now);
  // Chunk 3 finance test data (spec §7.1 example: 5,000 − 3,700 − 500
  // = 800 remaining) — same shared helper as npm run db:seed.
  seedFinanceData(database, now);
  // Chunk 4 equipment test data (spec §9–§11 examples: rented crane
  // 57,000 ÷ 20 = 2,850; owned Hilux 30,000 ÷ 30 × 8 = 8,000 idle) —
  // same shared helper as npm run db:seed.
  seedEquipmentData(database, now);
  // Chunk 5 inventory test data (spec §12 example: SAR 5,000 PPE purchase
  // = SAR 5,000 expense + stock increase) — same shared helper as
  // npm run db:seed.
  seedInventoryData(database, now);
  // Chunk 6 structures test data (spec §13 example: Tower 124, base
  // complete / upper in progress, SAR 25,000 claimed for the base
  // portion) — same shared helper as npm run db:seed.
  seedStructuresData(database, now);
  // Chunk 7 budgets (Diesel / Grocery, Dec 2026) + the TAICON CR
  // company document — same shared helper as npm run db:seed. No
  // transactions are invented; the ledger/P&L compute from the
  // Chunks 2–6 seed data.
  seedLedgerData(database, now);
}

export function cuid(): string {
  // Prisma-compatible cuid-ish id: "c" + 24 base36 chars.
  return (
    "c" +
    Date.now().toString(36) +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10)
  ).slice(0, 25);
}

export function nowIso(): string {
  return new Date().toISOString();
}
