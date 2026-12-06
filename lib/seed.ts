// Seed data (Chunk 0). Idempotent — safe to run more than once.
// - Exactly 1 company: TAICON (BTIC and Island are in the model, not seeded).
// - Exactly 4 users, one per role (spec §3). Temporary passwords — change on
//   first login. Defaults are documented in chunks/00-foundation.md.
// - Master Data starter values taken from the spec's own examples (§5.2, §7.2,
//   §9.1, §16), so dropdowns are usable from day one instead of empty.
import { getDb, cuid, nowIso } from "./db";
import { hashPassword } from "./auth";
import { SEED_USERS, MASTER_DATA_SEED } from "./seed-data";

export { SEED_USERS, MASTER_DATA_SEED };

export async function seed() {
  const db = getDb();
  const now = nowIso();

  db.prepare(
    `INSERT OR IGNORE INTO companies (id, name, legal_name, status, created_at, updated_at)
     VALUES (?, 'TAICON', 'TAICON', 'ACTIVE', ?, ?)`
  ).run("c-taicon-company", now, now);

  for (const u of SEED_USERS) {
    const existing = db.prepare("SELECT id FROM users WHERE username = ?").get(u.username) as { id: string } | undefined;
    if (!existing) {
      const hash = await hashPassword(u.password);
      db.prepare(
        `INSERT INTO users (id, full_name, username, password_hash, role, status, password_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 'ACTIVE', 'TEMPORARY', ?, ?)`
      ).run(u.id, u.fullName, u.username, hash, u.role, now, now);
    }
  }

  for (const [type, labels] of Object.entries(MASTER_DATA_SEED)) {
    labels.forEach((label, i) => {
      db.prepare(
        `INSERT OR IGNORE INTO master_list_values (id, type, label, is_active, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, 1, ?, ?, ?)`
      ).run(cuid(), type, label, i, now, now);
    });
  }

  // Occupation → required-document placeholders (spec §5.2). Medical
  // Certificate is required for every occupation; the rest are the spec's
  // examples. TAICON fills in the final list later.
  const med = db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label='Medical Certificate'").get() as { id: string } | undefined;
  if (med) {
    const occupations = db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND is_active=1").all() as { id: string }[];
    for (const occ of occupations) {
      db.prepare(
        `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
         VALUES (?, ?, ?, 1, 'Spec §5.2 placeholder — confirm with TAICON', ?)`
      ).run(cuid(), occ.id, med.id, now);
    }
  }
  // Spec §5.2 example rules (still placeholders — confirm with TAICON).
  const specRules: Record<string, string> = {
    "Project Manager": "Education Certificate",
    Engineer: "Education Certificate",
    Foreman: "Education Certificate",
    "Safety Officer": "NEBOSH Certificate",
    Lineman: "Work-at-Height TUV",
    "Permit Receiver": "Permit Receiver TUV",
    Rigger: "Rigger TUV",
    Driver: "Driving Licence",
    Operator: "Operator TUV",
  };
  for (const [occLabel, docLabel] of Object.entries(specRules)) {
    const occ = db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(occLabel) as { id: string } | undefined;
    const doc = db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(docLabel) as { id: string } | undefined;
    if (occ && doc) {
      db.prepare(
        `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
         VALUES (?, ?, ?, 1, 'Spec §5.2 example — confirm with TAICON', ?)`
      ).run(cuid(), occ.id, doc.id, now);
    }
  }

  // Chunk 1 test employees (only when the register is empty). Realistic
  // data chosen to show every expiry state as of Dec 2026: one Iqama
  // Expiring Soon (20 days), one Driving Licence Expired, the rest Normal,
  // and one missing required document (Medical Certificate for the Lineman).
  seedTestEmployees(db, now);
}

function seedTestEmployees(db: ReturnType<typeof getDb>, now: string) {
  const count = db.prepare("SELECT COUNT(*) AS n FROM employees").get() as { n: number };
  if (count.n > 0) return;
  const company = db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const occId = (label: string): string => {
    const row = db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed occupation missing: ${label}`);
    return row.id;
  };
  const docTypeId = (label: string) =>
    (db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(label) as { id: string } | undefined)?.id;
  const insertEmployee = (e: Record<string, string | null>) => {
    db.prepare(
      `INSERT OR IGNORE INTO employees (id, employee_code, full_name, arabic_name, father_name, date_of_birth, nationality,
        company_id, project_id, occupation_id, status, joining_date, iqama_number, passport_number, border_number,
        visa_number, insurance_number, bank_name, account_number, iban, saudi_contact, home_contact, email, photo_file_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      e.id, e.employee_code, e.full_name, e.arabic_name, e.father_name, e.date_of_birth, e.nationality,
      company.id, null, e.occupation_id, "WORKING", e.joining_date, e.iqama_number, e.passport_number,
      e.border_number, e.visa_number, e.insurance_number, e.bank_name, e.account_number, e.iban,
      e.saudi_contact, e.home_contact, e.email, null, now, now
    );
  };
  const insertDoc = (employeeId: string, typeLabel: string, number: string, issue: string, expiry: string) => {
    const typeId = docTypeId(typeLabel);
    if (!typeId) return;
    db.prepare(
      `INSERT INTO employee_documents (id, employee_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`
    ).run(cuid(), employeeId, typeId, number, issue, expiry, now, now);
  };
  insertEmployee({
    id: "c-emp-test-1", employee_code: "EMP-0001", full_name: "Muhammad Ahmed", arabic_name: "محمد أحمد",
    father_name: "Abdul Ahmed", date_of_birth: "1990-05-12", nationality: "Pakistani",
    occupation_id: occId("Lineman"), joining_date: "2025-01-15",
    iqama_number: "2345678901", passport_number: "AB1234567", border_number: "987654321",
    visa_number: "11223344", insurance_number: "INS-1001", bank_name: "Al Rajhi",
    account_number: "1234567890", iban: "SA1234567890123456789012",
    saudi_contact: "+966 55 111 2222", home_contact: "+92 300 1112222", email: "m.ahmed@example.com",
  });
  insertDoc("c-emp-test-1", "Iqama", "2345678901", "2025-01-01", "2026-12-26");
  insertDoc("c-emp-test-1", "Passport", "AB1234567", "2022-06-01", "2027-06-01");
  insertDoc("c-emp-test-1", "Work-at-Height TUV", "TUV-7781", "2026-02-01", "2027-02-01");
  insertEmployee({
    id: "c-emp-test-2", employee_code: "EMP-0002", full_name: "Rajesh Kumar", arabic_name: null,
    father_name: "Suresh Kumar", date_of_birth: "1988-09-03", nationality: "Indian",
    occupation_id: occId("Driver"), joining_date: "2024-03-10",
    iqama_number: "3456789012", passport_number: "CD7654321", border_number: "876543210",
    visa_number: "55667788", insurance_number: "INS-1002", bank_name: "SNB",
    account_number: "0987654321", iban: "SA0987654321098765432109",
    saudi_contact: "+966 55 333 4444", home_contact: "+91 98111 22233", email: "r.kumar@example.com",
  });
  insertDoc("c-emp-test-2", "Driving Licence", "DL-55210", "2024-03-01", "2026-12-01");
  insertDoc("c-emp-test-2", "Medical Certificate", "MED-9910", "2026-06-01", "2027-03-15");
  insertDoc("c-emp-test-2", "Iqama", "3456789012", "2024-03-01", "2027-01-20");
}
