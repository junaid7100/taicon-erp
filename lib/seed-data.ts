// Seed data (Chunk 0) — no imports, so lib/db.ts can use it for
// auto-seeding on serverless hosts without a circular import.
// - Exactly 1 company: TAICON (BTIC and Island are in the model, not seeded).
// - Exactly 4 users, one per role (spec §3). Temporary passwords — change on
//   first login. Defaults are documented in chunks/00-foundation.md.
// - Master Data starter values taken from the spec's own examples (§5.2, §7.2,
//   §9.1, §16), so dropdowns are usable from day one instead of empty.
// Fixed ids (not random cuid): on serverless hosts each instance seeds its
// own fresh DB, and a JWT session carries the user id — fixed ids keep a
// login working across instances. Local DBs already seeded keep their ids.
// The same applies to the Chunk 1 test employees/documents below: fixed ids
// make the seed idempotent on every instance, local or serverless.

// Spec §5.2 example rules (placeholders — confirm with TAICON): occupation
// label -> required document-type label. Medical Certificate for every
// occupation is seeded separately (see seedHrTestData) — these 9 are the
// spec's examples, for 18 rules in total.
export const SPEC_RULES: [string, string][] = [
  ["Project Manager", "Education Certificate"],
  ["Engineer", "Education Certificate"],
  ["Foreman", "Education Certificate"],
  ["Safety Officer", "NEBOSH Certificate"],
  ["Lineman", "Work-at-Height TUV"],
  ["Permit Receiver", "Permit Receiver TUV"],
  ["Rigger", "Rigger TUV"],
  ["Driver", "Driving Licence"],
  ["Operator", "Operator TUV"],
];

// Chunk 1 test employees. Realistic data chosen to show every expiry state
// as of Dec 2026: one Iqama Expiring Soon (20 days), one Driving Licence
// Expired, the rest Normal, and one missing required document (Medical
// Certificate for the Lineman). Only seeded when the register is empty.
export const TEST_EMPLOYEES = [
  {
    id: "c-emp-test-1", employeeCode: "EMP-0001", fullName: "Muhammad Ahmed", arabicName: "محمد أحمد",
    fatherName: "Abdul Ahmed", dateOfBirth: "1990-05-12", nationality: "Pakistani",
    occupation: "Lineman", joiningDate: "2025-01-15",
    iqamaNumber: "2345678901", passportNumber: "AB1234567", borderNumber: "987654321",
    visaNumber: "11223344", insuranceNumber: "INS-1001", bankName: "Al Rajhi",
    accountNumber: "1234567890", iban: "SA1234567890123456789012",
    saudiContact: "+966 55 111 2222", homeContact: "+92 300 1112222", email: "m.ahmed@example.com",
  },
  {
    id: "c-emp-test-2", employeeCode: "EMP-0002", fullName: "Rajesh Kumar", arabicName: null,
    fatherName: "Suresh Kumar", dateOfBirth: "1988-09-03", nationality: "Indian",
    occupation: "Driver", joiningDate: "2024-03-10",
    iqamaNumber: "3456789012", passportNumber: "CD7654321", borderNumber: "876543210",
    visaNumber: "55667788", insuranceNumber: "INS-1002", bankName: "SNB",
    accountNumber: "0987654321", iban: "SA0987654321098765432109",
    saudiContact: "+966 55 333 4444", homeContact: "+91 98111 22233", email: "r.kumar@example.com",
  },
] as const;

// Test documents, keyed by employee code. Fixed ids (c-doc-test-N) so a
// re-run never duplicates them; INSERT OR IGNORE is the second guard.
export const TEST_DOCUMENTS = [
  { id: "c-doc-test-1", employeeCode: "EMP-0001", type: "Iqama", number: "2345678901", issue: "2025-01-01", expiry: "2026-12-26" },
  { id: "c-doc-test-2", employeeCode: "EMP-0001", type: "Passport", number: "AB1234567", issue: "2022-06-01", expiry: "2027-06-01" },
  { id: "c-doc-test-3", employeeCode: "EMP-0001", type: "Work-at-Height TUV", number: "TUV-7781", issue: "2026-02-01", expiry: "2027-02-01" },
  { id: "c-doc-test-4", employeeCode: "EMP-0002", type: "Driving Licence", number: "DL-55210", issue: "2024-03-01", expiry: "2026-12-01" },
  { id: "c-doc-test-5", employeeCode: "EMP-0002", type: "Medical Certificate", number: "MED-9910", issue: "2026-06-01", expiry: "2027-03-15" },
  { id: "c-doc-test-6", employeeCode: "EMP-0002", type: "Iqama", number: "3456789012", issue: "2024-03-01", expiry: "2027-01-20" },
] as const;
// Chunk 2 base salaries (spec §6.2 — Finance-controlled). Realistic
// spec-example values: EMP-0001 SAR 3,000 is the spec §6.3 worked-example
// base salary; EMP-0002 SAR 2,500. Seeded via seedPayrollData, called by
// BOTH seed paths (lib/db.ts seedIfEmpty and lib/seed.ts), so local and
// live seeds agree — the same shared-source rule as the Chunk 1 fix.
export const TEST_SALARIES = [
  { employeeCode: "EMP-0001", baseSalary: 3000 },
  { employeeCode: "EMP-0002", baseSalary: 2500 },
] as const;

/**
 * Seed the Chunk 2 base salaries for the 2 test employees. Idempotent:
 * a profile is inserted only when the employee has none, and the
 * SALARY_CHANGE history entry is written with it (actor null = seed).
 * Runs after the employees exist — callers must call seedHrTestData first.
 */
export function seedPayrollData(db: SeedDatabase, now: string): void {
  for (const s of TEST_SALARIES) {
    const emp = db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(s.employeeCode) as { id: string } | undefined;
    if (!emp) continue;
    const existing = db.prepare("SELECT id FROM salary_profiles WHERE employee_id = ?").get(emp.id) as { id: string } | undefined;
    if (existing) continue;
    const id = `c-salary-${s.employeeCode.toLowerCase()}`;
    db.prepare(
      `INSERT OR IGNORE INTO salary_profiles (id, employee_id, base_salary, effective_from, updated_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(id, emp.id, s.baseSalary, "2026-01-01", now, now);
    db.prepare(
      `INSERT INTO employee_history (id, employee_id, event_type, summary, old_value, new_value, actor_id, created_at)
       VALUES (?, ?, 'SALARY_CHANGE', ?, NULL, ?, NULL, ?)`
    ).run(
      `c-hist-salary-${s.employeeCode.toLowerCase()}`,
      emp.id,
      `Base salary set to SAR ${s.baseSalary.toLocaleString("en-US")} (seed)`,
      JSON.stringify({ baseSalary: s.baseSalary }),
      now
    );
  }
}

// Chunk 3 finance seed (spec §7.1 example, reproduced exactly).
// One petty-cash allocation for TAICON: SAR 5,000 to foreman Ahmed Khan
// (company level — no projects are seeded yet), 2026-12-01.
// Petty-cash expenses in Dec 2026 total SAR 3,700 (Grocery 800 + Diesel
// 1,500 + Tools 1,400), and one worker advance of SAR 500 for EMP-0001
// linked to the allocation — so the allocation's remaining balance is the
// spec example's SAR 800 (5,000 − 3,700 − 500).
// The advance is dated 2027-01-05 on purpose: a Dec 2026 payroll run
// recovers every open advance dated on or before its month-end (Chunk 2),
// so a December-dated seed advance would change the Chunk 2 worked
// example (EMP-0001 net SAR 2,755) when that run is re-created. The
// advance still reduces the allocation balance from the day it is paid,
// whichever month it falls in. Plus one VAT direct payment (Workshop,
// base 2,000 + VAT 300 = 2,300) and one G&A expense (Office Rent 4,500).
export const TEST_PETTY_CASH = {
  allocation: { id: "c-pc-alloc-1", foremanName: "Ahmed Khan", date: "2026-12-01", amount: 5000, reference: "PC-2026-12-001" },
  expenses: [
    { id: "c-exp-seed-1", date: "2026-12-02", category: "Grocery", amount: 800, party: "Lulu Hypermarket", invoice: "INV-1001" },
    { id: "c-exp-seed-2", date: "2026-12-05", category: "Diesel", amount: 1500, party: "Hail Petrol Station", invoice: "INV-1002" },
    { id: "c-exp-seed-3", date: "2026-12-08", category: "Tools", amount: 1400, party: "Hail Hardware Store", invoice: "INV-1003" },
  ],
  advance: { id: "c-adv-pc-seed-1", linkId: "c-pc-link-1", employeeCode: "EMP-0001", date: "2027-01-05", amount: 500, reference: "ADV-PC-001" },
  directExpense: { id: "c-exp-seed-4", date: "2026-12-10", category: "Workshop", base: 2000, vatRate: 15, party: "Hail Workshop", invoice: "INV-1004" },
  gaExpense: { id: "c-exp-seed-5", date: "2026-12-12", gaCategory: "Office Rent", amount: 4500, party: "Office landlord", invoice: "GA-1001" },
} as const;

/**
 * Seed the Chunk 3 finance test data. Idempotent: runs only when no
 * petty-cash allocation exists yet. Called by BOTH seed paths
 * (lib/db.ts seedIfEmpty and lib/seed.ts), after seedPayrollData, so
 * local and live seeds agree — the same shared-source rule as Chunks 1–2.
 */
export function seedFinanceData(db: SeedDatabase, now: string): void {
  const count = db.prepare("SELECT COUNT(*) AS n FROM petty_cash_allocations").get() as { n: number };
  if (count.n > 0) return;
  const company = db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = (type: string, label: string): string => {
    const row = db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const a = TEST_PETTY_CASH.allocation;
  db.prepare(
    `INSERT OR IGNORE INTO petty_cash_allocations (id, company_id, project_id, foreman_name, allocation_date, amount, reference, notes, attachment_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, 'Spec §7.1 example allocation — seed', NULL, NULL, ?, ?)`
  ).run(a.id, company.id, a.foremanName, a.date, a.amount, a.reference, now, now);
  const pettyCashMethod = mvId("PAYMENT_METHOD", "Petty Cash");
  const bankMethod = mvId("PAYMENT_METHOD", "Bank Transfer");
  for (const e of TEST_PETTY_CASH.expenses) {
    db.prepare(
      `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
         tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
         party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, NULL, ?, NULL, 0, ?, 'NON_VAT', ?, NULL, 0, ?, ?, ?, ?, ?, 'Seed expense — spec §7.1 example', NULL, NULL, ?, ?)`
    ).run(e.id, company.id, mvId("EXPENSE_CATEGORY", e.category), e.date, e.amount, e.amount, pettyCashMethod, a.id, e.party, e.invoice, now, now);
  }
  const d = TEST_PETTY_CASH.directExpense;
  const vat = Math.round((d.base * d.vatRate) / 100 * 100) / 100;
  db.prepare(
    `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
       tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
       party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, ?, NULL, 0, ?, 'VAT', ?, ?, ?, ?, ?, NULL, ?, ?, 'Seed direct payment — VAT example', NULL, NULL, ?, ?)`
  ).run(d.id, company.id, mvId("EXPENSE_CATEGORY", d.category), d.date, d.base, d.vatRate, vat, d.base + vat, bankMethod, d.party, d.invoice, now, now);
  const g = TEST_PETTY_CASH.gaExpense;
  db.prepare(
    `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
       tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
       party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, NULL, ?, 1, ?, 'NON_VAT', ?, NULL, 0, ?, ?, NULL, ?, ?, 'Seed Company G&A expense', NULL, NULL, ?, ?)`
  ).run(g.id, company.id, mvId("GA_CATEGORY", g.gaCategory), g.date, g.amount, g.amount, bankMethod, g.party, g.invoice, now, now);
  // Worker advance paid from the allocation (Chunk 2 model, reused — not
  // duplicated). Dated Jan 2027, see the note above.
  const adv = TEST_PETTY_CASH.advance;
  const emp = db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(adv.employeeCode) as { id: string } | undefined;
  if (emp) {
    db.prepare(
      `INSERT OR IGNORE INTO employee_advances (id, employee_id, advance_date, amount, reason, reference, recovered_amount, status, recovered_in_run_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Personal advance — paid from petty cash (seed)', ?, 0, 'OPEN', NULL, NULL, ?, ?)`
    ).run(adv.id, emp.id, adv.date, adv.amount, adv.reference, now, now);
    db.prepare(
      `INSERT OR IGNORE INTO petty_cash_advance_links (id, allocation_id, advance_id, created_at) VALUES (?, ?, ?, ?)`
    ).run(adv.linkId, a.id, adv.id, now);
  }
}

export const SEED_USERS = [
  { id: "u-chief-admin", fullName: "Chief Admin", username: "chief.admin", role: "CHIEF_ADMIN", password: "Taicon2026!" },
  { id: "u-hr-manager", fullName: "HR Manager", username: "hr.manager", role: "HR", password: "Taicon2026!" },
  { id: "u-finance-manager", fullName: "Finance Manager", username: "finance.manager", role: "FINANCE", password: "Taicon2026!" },
  { id: "u-site-admin", fullName: "Site Admin", username: "site.admin", role: "ADMIN", password: "Taicon2026!" },
] as const;

// Minimal shape of the database handle seedHrTestData needs — structural,
// so both lib/db.ts (auto-seed on serverless) and lib/seed.ts (npm run
// db:seed) can pass their DatabaseSync without this file importing them
// (that would be a circular import).
export interface SeedDatabase {
  prepare(sql: string): {
    run(...args: unknown[]): { changes: number | bigint };
    get(...args: unknown[]): Record<string, unknown> | undefined;
    all(...args: unknown[]): Record<string, unknown>[];
  };
}

/**
 * Seed the Chunk 1 HR test data — the 9 spec §5.2 example rules and the
 * 2 test employees + 6 test documents. Single source of truth, used by
 * BOTH seed paths: lib/db.ts seedIfEmpty (the Vercel cold-start auto-seed)
 * and lib/seed.ts (npm run db:seed). Before this fix the test employees
 * lived only in lib/seed.ts, so the live site seeded 0 employees and 0
 * documents while local had 2 + 6 — the main issue from the 6 Dec 2026
 * live test. Idempotent: rules and employees use INSERT OR IGNORE, and
 * documents are only written for employees that have none yet.
 */
export function seedHrTestData(db: SeedDatabase, now: string): void {
  // Spec §5.2 example rules (Medical Certificate for all occupations is
  // seeded by the caller, as before — this adds the 9 examples, 18 total).
  for (const [occLabel, docLabel] of SPEC_RULES) {
    const occ = db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(occLabel) as { id: string } | undefined;
    const doc = db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(docLabel) as { id: string } | undefined;
    if (occ && doc) {
      db.prepare(
        `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
         VALUES (?, ?, ?, 1, 'Spec §5.2 example — confirm with TAICON', ?)`
      ).run(`c-req-spec-${occLabel}`, occ.id, doc.id, now);
    }
  }

  // Test employees — only when the register is empty (real data added
  // later must never be wiped or duplicated by a re-seed).
  const count = db.prepare("SELECT COUNT(*) AS n FROM employees").get() as { n: number };
  if (count.n > 0) return;
  const company = db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const occId = (label: string): string => {
    const row = db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed occupation missing: ${label}`);
    return row.id;
  };
  for (const e of TEST_EMPLOYEES) {
    db.prepare(
      `INSERT OR IGNORE INTO employees (id, employee_code, full_name, arabic_name, father_name, date_of_birth, nationality,
        company_id, project_id, occupation_id, status, joining_date, iqama_number, passport_number, border_number,
        visa_number, insurance_number, bank_name, account_number, iban, saudi_contact, home_contact, email, photo_file_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      e.id, e.employeeCode, e.fullName, e.arabicName, e.fatherName, e.dateOfBirth, e.nationality,
      company.id, null, occId(e.occupation), "WORKING", e.joiningDate, e.iqamaNumber, e.passportNumber,
      e.borderNumber, e.visaNumber, e.insuranceNumber, e.bankName, e.accountNumber, e.iban,
      e.saudiContact, e.homeContact, e.email, null, now, now
    );
  }
  for (const d of TEST_DOCUMENTS) {
    const emp = db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(d.employeeCode) as { id: string } | undefined;
    const typeRow = db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(d.type) as { id: string } | undefined;
    if (!emp || !typeRow) continue;
    db.prepare(
      `INSERT OR IGNORE INTO employee_documents (id, employee_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?)`
    ).run(d.id, emp.id, typeRow.id, d.number, d.issue, d.expiry, now, now);
  }
}

export const MASTER_DATA_SEED: Record<string, string[]> = {
  OCCUPATION: ["Lineman", "Foreman", "Driver", "Operator", "Safety Officer", "Project Manager", "Engineer", "Rigger", "Permit Receiver"],
  EQUIPMENT_TYPE: ["Crane", "Forklift", "Trailer", "Boom Truck", "Hilux", "Daina", "Coaster", "GCP"],
  EQUIPMENT_STATUS: ["Present", "Absent", "Idle", "Breakdown", "Maintenance", "Not Joined", "Off-Hire"],
  EXPENSE_CATEGORY: ["Grocery", "Petrol", "Diesel", "Safety", "Medical", "Tools", "Mobil Oil", "Workshop", "Camp Rent", "Electricity", "Travel", "Miscellaneous"],
  DUTY_TYPE: ["Overtime", "Friday Duty", "Watchman Duty"],
  DOCUMENT_TYPE: ["Iqama", "Passport", "Medical Certificate", "Education Certificate", "NEBOSH Certificate", "Work-at-Height TUV", "Permit Receiver TUV", "Rigger TUV", "Driving Licence", "Operator TUV", "Insurance", "CR", "Zakat", "GOSI", "Saudization", "Chamber", "Tax", "National Address", "Bank", "VAT"],
  INVENTORY_CATEGORY: ["PPE", "Tools", "Rigging", "Emergency Equipment"],
  STRUCTURE_TYPE: ["Tower", "Substation Structure", "Other"],
  WORK_COMPONENT: ["Base Erection", "Upper Erection", "Tightening"],
  UNIT: ["Piece", "Pair", "Set", "Day", "Hour", "Kg", "Litre"],
  PAYMENT_METHOD: ["Petty Cash", "Direct Company Payment", "Bank Transfer", "Cash", "Other"],
  DEDUCTION_TYPE: ["Violation Penalty", "Traffic Violation", "Early Uniform / PPE Issue", "Other"],
  GA_CATEGORY: ["Registration", "Chamber", "Tax", "Zakat", "GOSI", "Muqeem", "Qiwa", "Tamm", "Bank Fees", "Mudad", "Labour / Jawazat", "Insurance", "Vehicle Services", "Legal Expenses", "Office Rent", "Domain", "Subscriptions", "Air Tickets", "Other"],
};
