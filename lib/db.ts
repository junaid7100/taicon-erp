// Database layer — dual engine (Chunk 11: PostgreSQL migration, 6 Dec 2026).
//
// Engine selection by database URL:
// - postgres:// or postgresql://  -> PostgreSQL 16 via `pg` (the real database).
// - file:... (or unset)          -> local SQLite file via Node 24 node:sqlite
//   (kept for offline use). The two engines expose ONE async
//   interface, so every caller just awaits .get()/.all()/.run().
//
// URL resolution (Chunk 12, 6 Dec 2026 — Neon on Vercel): the Neon Vercel
// integration stores its connection strings as integration-store secrets,
// which the Vercel API cannot return decrypted, so the app cannot be pointed
// at Neon by copying the value into DATABASE_URL. Instead the app reads the
// integration's own variables directly, in this order:
//   NEON_POSTGRES_PRISMA_URL (pooled, Prisma-ready) ->
//   NEON_POSTGRES_URL (pooled) -> DATABASE_URL (local dev / fallback).
// The old Vercel DATABASE_URL=file:./data/taicon.db is therefore harmless
// and left in place (it also keeps `prisma generate` happy at build time);
// the live site never reaches the SQLite path while the NEON_* vars exist.
// Tables on Neon are created by `prisma db push` (see vercel.json
// buildCommand), which uses the direct/non-pooling URL — DDL must not run
// through the PgBouncer transaction pooler.
//
// Why async: node:sqlite is synchronous but PostgreSQL has no synchronous
// driver for Node — every Postgres call is a Promise. A full rewrite of the
// 556 queries to Prisma Client was not attempted (too large to verify in one
// pass); instead this layer keeps the existing query text and translates the
// small set of SQLite-dialect constructs the codebase actually uses:
//   ?            -> $1, $2, ... (positional params, outside string literals)
//   datetime('now') -> now()
//   INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING
//   boolean columns (is_active, is_g_and_a, required, friday_duty,
//     watchman_duty, watchman_double, is_read, external_rental,
//     early_issue) written as 1/0 -> TRUE/FALSE, in `col = 1` comparisons,
//     `col IN (0,1)`, INSERT value lists, and 1/0 parameters
//   LIKE -> ILIKE (SQLite LIKE is case-insensitive; Postgres LIKE is not)
//   `col IS ?` / `col IS NOT ?` -> `col IS [NOT] DISTINCT FROM $n`
//     (SQLite's NULL-safe equality idiom; Postgres has no `IS $n`)
//   LIMIT ? / OFFSET ? work as parameters in both engines
//   COUNT(*)/SUM() ints and numeric() come back as JS numbers;
//   timestamps come back as ISO strings, exactly as the SQLite layer stored
//   them (the app compares/formats timestamps as strings).
// DDL is NOT translated here: Postgres tables are created by
// `prisma db push` from prisma/schema.prisma (the canonical model, provider
// "postgresql"); the SQLite DDL in lib/db/migrations/001.sql is used only by
// the SQLite path. Seeding (seedIfEmpty + lib/seed-data.ts helpers) runs
// through this same interface on both engines, so local and live seeds agree.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { join, dirname, isAbsolute } from "node:path";
import { hashSync } from "bcryptjs";
import { Pool, types as pgTypes } from "pg";
import { MIGRATION_SQL } from "./db/migration-sql";
import { SEED_USERS, MASTER_DATA_SEED, seedHrTestData, seedPayrollData, seedFinanceData, seedEquipmentData, seedInventoryData, seedStructuresData, seedLedgerData } from "./seed-data";

export type Role = "HR" | "FINANCE" | "ADMIN" | "CHIEF_ADMIN";

export interface SessionUser {
  id: string;
  fullName: string;
  username: string;
  role: Role;
}

export interface DbStatement {
  get(...args: unknown[]): Promise<Record<string, unknown> | undefined>;
  all(...args: unknown[]): Promise<Record<string, unknown>[]>;
  run(...args: unknown[]): Promise<{ changes: number | bigint }>;
}

export interface DbHandle {
  prepare(sql: string): DbStatement;
  exec(sql: string): Promise<void>;
}

// ---------------------------------------------------------------------------
// PostgreSQL value handling
// ---------------------------------------------------------------------------

// pg returns int8/numeric as strings and timestamps as Date objects by
// default. The app was written against SQLite, where COUNT(*) is a number
// and timestamps are ISO strings — parse them back to the same shapes.
pgTypes.setTypeParser(20, (v: string) => parseInt(v, 10)); // int8
pgTypes.setTypeParser(1700, (v: string) => parseFloat(v)); // numeric
pgTypes.setTypeParser(1082, (v: string) => v); // date -> "YYYY-MM-DD"
function isoTimestamp(v: string): string {
  // "2026-12-06 15:04:05.123" (timestamp) or "... +00" (timestamptz).
  const s = v.replace(" ", "T").replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const d = new Date(s.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(s) ? s : s + "Z");
  if (Number.isNaN(d.getTime())) return v;
  const iso = d.toISOString();
  // Date-only fields (expense_date, work_date, issue_date, expiry_date,
  // joining_date, ...) are stored as midnight UTC timestamps, while
  // SQLite stored them as "YYYY-MM-DD" text. Return the date part for
  // midnight timestamps so reads match the SQLite shape exactly (the app
  // validates/consumes them as YYYY-MM-DD everywhere); real timestamps
  // keep their full ISO form.
  if (iso.endsWith("T00:00:00.000Z")) return iso.slice(0, 10);
  return iso;
}
pgTypes.setTypeParser(1114, isoTimestamp); // timestamp without tz
pgTypes.setTypeParser(1184, isoTimestamp); // timestamptz

const BOOL_COLS = new Set([
  "early_issue",
  "external_rental",
  "friday_duty",
  "is_active",
  "is_g_and_a",
  "is_read",
  "required",
  "watchman_double",
  "watchman_duty",
]);

interface TranslatedSql {
  text: string;
  /** paramCols[i] = column name bound to $i+1, or null when unknown. */
  paramCols: (string | null)[];
}

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inS = false;
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inS) {
      cur += ch;
      if (ch === "'") {
        if (s[i + 1] === "'") { cur += s[i + 1]; i++; } else inS = false;
      }
      continue;
    }
    if (ch === "'") { inS = true; cur += ch; continue; }
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) { parts.push(cur); cur = ""; continue; }
    cur += ch;
  }
  parts.push(cur);
  return parts;
}

// `col IS ?` / `col IS NOT ?` — SQLite's NULL-safe equality idiom
// (a NULL parameter matches NULL rows). Postgres has no `IS $n` form;
// the equivalent is `IS [NOT] DISTINCT FROM`. Only outside string
// literals; `IS NULL` / `IS NOT NULL` are left alone.
function rewriteIsParam(s: string): string {
  let out = "";
  let i = 0;
  let inS = false;
  while (i < s.length) {
    const ch = s[i];
    if (inS) {
      out += ch;
      if (ch === "'") {
        if (s[i + 1] === "'") { out += s[i + 1]; i += 2; continue; }
        inS = false;
      }
      i++;
      continue;
    }
    if (ch === "'") { inS = true; out += ch; i++; continue; }
    if ((ch === "I" || ch === "i") && s.slice(i, i + 2).toUpperCase() === "IS"
      && !/[A-Za-z0-9_]/.test(s[i - 1] || "") && !/[A-Za-z0-9_]/.test(s[i + 2] || "")) {
      const rest = s.slice(i + 2);
      const mNot = rest.match(/^\s+NOT\s+\?/i);
      if (mNot) { out += "IS DISTINCT FROM ?"; i += 2 + mNot[0].length; continue; }
      const m = rest.match(/^\s+\?/);
      if (m) { out += "IS NOT DISTINCT FROM ?"; i += 2 + m[0].length; continue; }
    }
    out += ch;
    i++;
  }
  return out;
}

function translateSql(sql: string): TranslatedSql {
  let s = sql;
  let orIgnore = false;
  if (/INSERT\s+OR\s+IGNORE\s+INTO/i.test(s)) {
    orIgnore = true;
    s = s.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, "INSERT INTO");
  }
  // INSERT literal 1/0 -> TRUE/FALSE at boolean column positions (before
  // the ? -> $n pass, so positions still line up with the column list).
  const ins = s.match(/INSERT\s+INTO\s+["`]?(\w+)["`]?\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*)\)\s*;?\s*$/i);
  if (ins) {
    const cols = ins[2].split(",").map((c) => c.trim().replace(/["`]/g, ""));
    const vals = splitTopLevel(ins[3]);
    let changed = false;
    const fixed = vals.map((tok, idx) => {
      const t = tok.trim();
      if ((t === "1" || t === "0") && BOOL_COLS.has(cols[idx])) {
        changed = true;
        return t === "1" ? "TRUE" : "FALSE";
      }
      return tok;
    });
    if (changed) {
      s = s.slice(0, ins.index! + ins[0].indexOf(ins[3])) + fixed.join(",") + s.slice(ins.index! + ins[0].indexOf(ins[3]) + ins[3].length);
    }
  }
  s = s.replace(/datetime\('now'\)/gi, "now()");
  s = rewriteIsParam(s);
  // Tokenize: ? -> $n and LIKE -> ILIKE, only outside string literals.
  let out = "";
  let paramIndex = 0;
  let inS = false;
  let inD = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inS) {
      out += ch;
      if (ch === "'") {
        if (s[i + 1] === "'") { out += s[i + 1]; i++; } else inS = false;
      }
      continue;
    }
    if (inD) { out += ch; if (ch === '"') inD = false; continue; }
    if (ch === "'") { inS = true; out += ch; continue; }
    if (ch === '"') { inD = true; out += ch; continue; }
    if (ch === "?") { paramIndex++; out += "$" + paramIndex; continue; }
    if ((ch === "L" || ch === "l") && s.slice(i, i + 4).toUpperCase() === "LIKE"
      && !/[A-Za-z0-9_]/.test(s[i - 1] || "") && !/[A-Za-z0-9_]/.test(s[i + 4] || "")) {
      out += "ILIKE";
      i += 3;
      continue;
    }
    out += ch;
  }
  s = out;
  // Boolean literal comparisons: col = 1 / col = 0, col IN (0,1).
  for (const col of BOOL_COLS) {
    s = s.replace(new RegExp(`\\b${col}\\b\\s*=\\s*1\\b`, "gi"), `${col} = TRUE`);
    s = s.replace(new RegExp(`\\b${col}\\b\\s*=\\s*0\\b`, "gi"), `${col} = FALSE`);
    s = s.replace(new RegExp(`\\b${col}\\b\\s+IN\\s*\\(([^)]*)\\)`, "gi"), (_m, inner: string) => {
      const fixed = inner.replace(/\b1\b/g, "TRUE").replace(/\b0\b/g, "FALSE");
      return `${col} IN (${fixed})`;
    });
  }
  // Map each ? (in textual order) to its column, for 1/0 -> boolean coercion.
  const paramCols: (string | null)[] = new Array(paramIndex).fill(null);
  if (ins) {
    const cols = ins[2].split(",").map((c) => c.trim().replace(/["`]/g, ""));
    const vals = splitTopLevel(ins[3]);
    let p = 0;
    vals.forEach((tok, idx) => {
      if (tok.trim() === "?") { paramCols[p] = cols[idx] ?? null; p++; }
    });
  } else {
    // `col = ?` and `col IN (?, ...)` occurrences, in textual order.
    const re = /(\w+)\s*=\s*\?|(\w+)\s+IN\s*\(([^)]*)\)/gi;
    let m: RegExpExecArray | null;
    let ordinal = 0;
    // Walk ?s in order and assign them to the pattern that contains them.
    const qPositions: number[] = [];
    {
      let inS2 = false;
      for (let i = 0; i < sql.length; i++) {
        const ch = sql[i];
        if (inS2) { if (ch === "'") inS2 = false; continue; }
        if (ch === "'") { inS2 = true; continue; }
        if (ch === "?") qPositions.push(i);
      }
    }
    while ((m = re.exec(sql)) !== null) {
      const col = m[1] ?? m[2];
      const spanStart = m.index;
      const spanEnd = m.index + m[0].length;
      qPositions.forEach((pos, qi) => {
        if (pos >= spanStart && pos < spanEnd) paramCols[qi] = col;
      });
      void ordinal;
    }
  }
  if (orIgnore) {
    s = s.replace(/;\s*$/, "").trimEnd() + " ON CONFLICT DO NOTHING";
  }
  return { text: s, paramCols };
}

class PgStatement implements DbStatement {
  private t: TranslatedSql;
  constructor(
    private pool: Pool,
    private ready: Promise<void>,
    sql: string,
  ) {
    this.t = translateSql(sql);
  }
  private coerce(params: unknown[]): unknown[] {
    return params.map((v, i) => {
      const col = this.t.paramCols[i];
      if (col && BOOL_COLS.has(col)) {
        if (v === 1 || v === "1") return true;
        if (v === 0 || v === "0") return false;
      }
      return v === undefined ? null : v;
    });
  }
  // SQLite stores booleans as 1/0 numbers, and the app compares them with
  // `=== 1` / `=== 0` (28 sites). pg returns real booleans for boolean
  // columns, so convert them back to 1/0 on the read side to keep the
  // SQLite behaviour exactly. Keyed by column name (aliases keep the same
  // name everywhere in the app — verified 6 Dec 2026).
  private static normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === "boolean" && BOOL_COLS.has(k)) row[k] = v ? 1 : 0;
    }
    return row;
  }
  async get(...params: unknown[]): Promise<Record<string, unknown> | undefined> {
    await this.ready;
    const res = await this.pool.query(this.t.text, this.coerce(params));
    const row = res.rows[0] as Record<string, unknown> | undefined;
    return row ? PgStatement.normalizeRow(row) : undefined;
  }
  async all(...params: unknown[]): Promise<Record<string, unknown>[]> {
    await this.ready;
    const res = await this.pool.query(this.t.text, this.coerce(params));
    return (res.rows as Record<string, unknown>[]).map((r) => PgStatement.normalizeRow(r));
  }
  async run(...params: unknown[]): Promise<{ changes: number | bigint }> {
    await this.ready;
    const res = await this.pool.query(this.t.text, this.coerce(params));
    return { changes: res.rowCount ?? 0 };
  }
}

class PgDb implements DbHandle {
  private pool: Pool;
  private ready: Promise<void>;
  constructor(url: string) {
    // max 20: the dashboard/trends endpoints now run their independent
    // reads concurrently (Chunk 14 fix); 10 clients serialized them and
    // each queued query paid a full remote round-trip. Neon pooled
    // allows far more; 20 is still small.
    this.pool = new Pool({ connectionString: url, max: 20 });
    // First query runs the seed (tables already exist via prisma db push).
    // NOTE: the seed itself runs through a handle whose statements do NOT
    // wait for `ready` — otherwise the seed would deadlock on itself.
    // The catch keeps a transient seed failure (database briefly
    // unreachable at cold start) from poisoning this process forever:
    // without it, the rejected `ready` promise makes every later query
    // fail even after the database recovers. Queries still fail on their
    // own if the database is really down; the seed retries on the next
    // cold start (it is idempotent).
    this.ready = seedIfEmptyPg(this.seedHandle()).catch((err) => {
      console.error("[db] seed check failed (queries will still run):", err);
    });
  }
  /** Handle for the seed: same pool, statements run immediately. */
  private seedHandle(): DbHandle {
    const pool = this.pool;
    return {
      prepare: (sql: string) => new PgStatement(pool, Promise.resolve(), sql),
      exec: async (sql: string): Promise<void> => {
        const t = sql.trim();
        if (/^PRAGMA/i.test(t)) return;
        await pool.query(translateSql(sql).text);
      },
    };
  }
  prepare(sql: string): DbStatement {
    return new PgStatement(this.pool, this.ready, sql);
  }
  async exec(sql: string): Promise<void> {
    const t = sql.trim();
    if (/^PRAGMA/i.test(t)) return; // SQLite-only; no-op on Postgres.
    await this.ready;
    await this.pool.query(translateSql(sql).text);
  }
}

// ---------------------------------------------------------------------------
// SQLite backend (unchanged behaviour, async wrapper)
// ---------------------------------------------------------------------------

class SqliteStatement implements DbStatement {
  constructor(
    private stmt: ReturnType<DatabaseSync["prepare"]>,
    private ready: Promise<void>,
  ) {}
  async get(...args: unknown[]): Promise<Record<string, unknown> | undefined> {
    await this.ready;
    return this.stmt.get(...(args as never[])) as Record<string, unknown> | undefined;
  }
  async all(...args: unknown[]): Promise<Record<string, unknown>[]> {
    await this.ready;
    return this.stmt.all(...(args as never[])) as Record<string, unknown>[];
  }
  async run(...args: unknown[]): Promise<{ changes: number | bigint }> {
    await this.ready;
    const r = this.stmt.run(...(args as never[])) as { changes: number | bigint };
    return { changes: r.changes };
  }
}

class SqliteDb implements DbHandle {
  private ready: Promise<void>;
  constructor(
    private db: DatabaseSync,
    skipSeed = false,
  ) {
    // The seed runs through a handle that does not wait for `ready`
    // (otherwise it would deadlock on itself / recurse).
    this.ready = skipSeed
      ? Promise.resolve()
      : seedIfEmptySqlite(new SqliteDb(db, true));
  }
  prepare(sql: string): DbStatement {
    return new SqliteStatement(this.db.prepare(sql), this.ready);
  }
  async exec(sql: string): Promise<void> {
    await this.ready;
    this.db.exec(sql);
  }
}

// ---------------------------------------------------------------------------
// Engine selection + seeding (shared by both engines)
// ---------------------------------------------------------------------------

let handle: DbHandle | null = null;
let sqliteDb: DatabaseSync | null = null;

function isPostgresUrl(url: string | undefined): url is string {
  return !!url && (url.startsWith("postgres://") || url.startsWith("postgresql://"));
}

/**
 * Resolve the database URL (Chunk 12 — Neon on Vercel).
 * The Neon Vercel integration provides NEON_POSTGRES_PRISMA_URL (pooled,
 * Prisma-ready) and NEON_POSTGRES_URL (pooled); DATABASE_URL is the local /
 * fallback value. The `pg` driver ignores the `?pgbouncer=true` query param
 * in the Prisma-ready string, so either pooled URL works for this layer.
 */
export function resolveDatabaseUrl(): string | undefined {
  return (
    process.env.NEON_POSTGRES_PRISMA_URL ??
    process.env.NEON_POSTGRES_URL ??
    process.env.DATABASE_URL
  );
}

function resolveDataDir(): string {
  const dir = process.env.DATA_DIR;
  if (!dir) return join(process.cwd(), "data");
  return isAbsolute(dir) ? dir : join(process.cwd(), dir);
}

export function getDb(): DbHandle {
  if (handle) return handle;
  const url = resolveDatabaseUrl();
  if (isPostgresUrl(url)) {
    handle = new PgDb(url);
    return handle;
  }
  const dataDir = resolveDataDir();
  mkdirSync(dataDir, { recursive: true });
  const path = join(dataDir, "taicon.db");
  sqliteDb = new DatabaseSync(path);
  sqliteDb.exec("PRAGMA journal_mode = WAL;");
  sqliteDb.exec("PRAGMA foreign_keys = ON;");
  sqliteDb.exec(MIGRATION_SQL);
  // Seed the expiry-alert config (spec §5.3, confirmed 30 days, 6 Dec 2026).
  sqliteDb
    .prepare(
      "INSERT OR IGNORE INTO config_values (key, value) VALUES ('EXPIRY_ALERT_DAYS', '30')"
    )
    .run();
  handle = new SqliteDb(sqliteDb);
  return handle;
}

/**
 * Auto-seed an empty database (TAICON + 4 users + master-data values +
 * all chunk seed data). Idempotent and a no-op once any user exists.
 * Runs once, before the first query, on both engines. Set AUTO_SEED=0 to
 * disable (e.g. if a real database is attached and seeded externally).
 */
async function seedIfEmptyDb(db: DbHandle, insertConfig: boolean): Promise<void> {
  if (process.env.AUTO_SEED === "0") return;
  const row = (await db.prepare("SELECT COUNT(*) AS n FROM users").get()) as { n: number };
  if (row.n > 0) return;
  const now = nowIso();
  if (insertConfig) {
    await db
      .prepare(
        "INSERT OR IGNORE INTO config_values (key, value) VALUES ('EXPIRY_ALERT_DAYS', '30')"
      )
      .run();
  }
  await db
    .prepare(
      `INSERT OR IGNORE INTO companies (id, name, legal_name, status, created_at, updated_at)
       VALUES (?, 'TAICON', 'TAICON', 'ACTIVE', ?, ?)`
    )
    .run("c-taicon-company", now, now);
  for (const u of SEED_USERS) {
    const hash = hashSync(u.password, 12);
    await db
      .prepare(
        `INSERT INTO users (id, full_name, username, password_hash, role, status, password_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'TEMPORARY', ?, ?)`
      )
      .run(u.id, u.fullName, u.username, hash, u.role, now, now);
  }
  for (const [type, labels] of Object.entries(MASTER_DATA_SEED)) {
    for (let i = 0; i < labels.length; i++) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO master_list_values (id, type, label, is_active, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, 1, ?, ?, ?)`
        )
        .run(cuid(), type, labels[i], i, now, now);
    }
  }
  const med = (await db
    .prepare(
      "SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label='Medical Certificate'"
    )
    .get()) as { id: string } | undefined;
  if (med) {
    const occupations = (await db
      .prepare(
        "SELECT id FROM master_list_values WHERE type='OCCUPATION' AND is_active=1"
      )
      .all()) as { id: string }[];
    for (const occ of occupations) {
      await db
        .prepare(
          `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
           VALUES (?, ?, ?, 1, 'Spec §5.2 placeholder — confirm with TAICON', ?)`
        )
        .run(cuid(), occ.id, med.id, now);
    }
  }
  await seedHrTestData(db as never, now);
  await seedPayrollData(db as never, now);
  await seedFinanceData(db as never, now);
  await seedEquipmentData(db as never, now);
  await seedInventoryData(db as never, now);
  await seedStructuresData(db as never, now);
  await seedLedgerData(db as never, now);
}

async function seedIfEmptyPg(db: DbHandle): Promise<void> {
  await seedIfEmptyDb(db, false);
}

async function seedIfEmptySqlite(db: DbHandle): Promise<void> {
  await seedIfEmptyDb(db, false);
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
