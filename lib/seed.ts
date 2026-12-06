// Seed data (Chunk 0). Idempotent — safe to run more than once.
// - Exactly 1 company: TAICON (BTIC and Island are in the model, not seeded).
// - Exactly 4 users, one per role (spec §3). Temporary passwords — change on
//   first login. Defaults are documented in chunks/00-foundation.md.
// - Master Data starter values taken from the spec's own examples (§5.2, §7.2,
//   §9.1, §16), so dropdowns are usable from day one instead of empty.
import { getDb, cuid, nowIso } from "./db";
import { hashPassword } from "./auth";
import { SEED_USERS, MASTER_DATA_SEED, seedHrTestData, seedPayrollData, seedFinanceData, seedEquipmentData, seedInventoryData, seedStructuresData, seedLedgerData } from "./seed-data";

export { SEED_USERS, MASTER_DATA_SEED };

export async function seed() {
  const db = getDb();
  const now = nowIso();

  await db.prepare(
    `INSERT OR IGNORE INTO companies (id, name, legal_name, status, created_at, updated_at)
     VALUES (?, 'TAICON', 'TAICON', 'ACTIVE', ?, ?)`
  ).run("c-taicon-company", now, now);

  for (const u of SEED_USERS) {
    const existing = await db.prepare("SELECT id FROM users WHERE username = ?").get(u.username) as { id: string } | undefined;
    if (!existing) {
      const hash = await hashPassword(u.password);
      await db.prepare(
        `INSERT INTO users (id, full_name, username, password_hash, role, status, password_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'TEMPORARY', ?, ?)`
      ).run(u.id, u.fullName, u.username, hash, u.role, now, now);
    }
  }

  for (const [type, labels] of Object.entries(MASTER_DATA_SEED)) {
    for (let i = 0; i < labels.length; i++) {
      const label = labels[i];
      await db.prepare(
        `INSERT OR IGNORE INTO master_list_values (id, type, label, is_active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?)`
      ).run(cuid(), type, label, i, now, now);
    }
  }

  // Occupation → required-document placeholders (spec §5.2). Medical
  // Certificate is required for every occupation; the rest are the spec's
  // examples. TAICON fills in the final list later.
  const med = await db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label='Medical Certificate'").get() as { id: string } | undefined;
  if (med) {
    const occupations = await db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND is_active=1").all() as { id: string }[];
    for (const occ of occupations) {
      await db.prepare(
        `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
         VALUES (?, ?, ?, 1, 'Spec §5.2 placeholder — confirm with TAICON', ?)`
      ).run(cuid(), occ.id, med.id, now);
    }
  }
  // Chunk 1 HR test data (spec §5.2 example rules + 2 test employees +
  // 6 test documents) — shared helper in lib/seed-data.ts, the same one
  // lib/db.ts seedIfEmpty uses on serverless cold starts, so local and
  // live seeds can no longer drift apart.
  await seedHrTestData(db, now);
  // Chunk 2 base salaries for the 2 test employees (spec §6.2) — same
  // shared helper as the auto-seed, so local and live seeds agree.
  await seedPayrollData(db, now);
  // Chunk 3 finance test data (spec §7.1 example) — same shared helper
  // as the auto-seed, so local and live seeds agree.
  await seedFinanceData(db, now);
  // Chunk 4 equipment test data (spec §9–§11 examples) — same shared
  // helper as the auto-seed, so local and live seeds agree.
  await seedEquipmentData(db, now);
  // Chunk 5 inventory test data (spec §12 example: SAR 5,000 PPE purchase
  // = SAR 5,000 expense + stock increase) — same shared helper as the
  // auto-seed, so local and live seeds agree.
  await seedInventoryData(db, now);
  // Chunk 6 structures test data (spec §13 example: Tower 124, base
  // complete / upper in progress, SAR 25,000 claimed for the base
  // portion) — same shared helper as the auto-seed.
  await seedStructuresData(db, now);
  // Chunk 7 budgets + TAICON CR company document — same shared helper
  // as the auto-seed, so local and live seeds agree.
  await seedLedgerData(db, now);
}
