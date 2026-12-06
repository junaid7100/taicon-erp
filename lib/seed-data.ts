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
export async function seedPayrollData(db: SeedDatabase, now: string): Promise<void> {
  for (const s of TEST_SALARIES) {
    const emp = await db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(s.employeeCode) as { id: string } | undefined;
    if (!emp) continue;
    const existing = await db.prepare("SELECT id FROM salary_profiles WHERE employee_id = ?").get(emp.id) as { id: string } | undefined;
    if (existing) continue;
    const id = `c-salary-${s.employeeCode.toLowerCase()}`;
    await db.prepare(
      `INSERT OR IGNORE INTO salary_profiles (id, employee_id, base_salary, effective_from, updated_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(id, emp.id, s.baseSalary, "2026-01-01", now, now);
    await db.prepare(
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
// (company level — no projects are seeded yet), 2026-12-01. Ahmed Khan
// is the site foreman — a named holder with no ERP login, NOT a
// registered employee (the register has only Muhammad Ahmed and Rajesh
// Kumar). Petty-cash recipients are free-text names by design (spec
// §7.1: cash is handed to a foreman); the page labels the column
// "Recipient (foreman — no login)" so the name is never read as an
// employee. Do not "fix" this by adding a third employee — the
// 2-employee baseline is asserted by every test suite.
// Seed event dates are all on or before 06 Dec 2026 (the December
// scenario month's "today" at seed time): the Tools expense, the
// Workshop direct payment and the Office Rent G&A expense were moved
// from 08/10/12 Dec to 06 Dec by the 6 Dec 2026 live-check fix —
// amounts and totals are unchanged, so the spec example still holds
// exactly (5,000 − 3,700 − 500 = 800 remaining).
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
    { id: "c-exp-seed-3", date: "2026-12-06", category: "Tools", amount: 1400, party: "Hail Hardware Store", invoice: "INV-1003" },
  ],
  advance: { id: "c-adv-pc-seed-1", linkId: "c-pc-link-1", employeeCode: "EMP-0001", date: "2027-01-05", amount: 500, reference: "ADV-PC-001" },
  directExpense: { id: "c-exp-seed-4", date: "2026-12-06", category: "Workshop", base: 2000, vatRate: 15, party: "Hail Workshop", invoice: "INV-1004" },
  gaExpense: { id: "c-exp-seed-5", date: "2026-12-06", gaCategory: "Office Rent", amount: 4500, party: "Office landlord", invoice: "GA-1001" },
} as const;

/**
 * Seed the Chunk 3 finance test data. Idempotent: runs only when no
 * petty-cash allocation exists yet. Called by BOTH seed paths
 * (lib/db.ts seedIfEmpty and lib/seed.ts), after seedPayrollData, so
 * local and live seeds agree — the same shared-source rule as Chunks 1–2.
 */
export async function seedFinanceData(db: SeedDatabase, now: string): Promise<void> {
  const count = await db.prepare("SELECT COUNT(*) AS n FROM petty_cash_allocations").get() as { n: number };
  if (count.n > 0) return;
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = async (type: string, label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const a = TEST_PETTY_CASH.allocation;
  await db.prepare(
    `INSERT OR IGNORE INTO petty_cash_allocations (id, company_id, project_id, foreman_name, allocation_date, amount, reference, notes, attachment_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, 'Spec §7.1 example allocation — seed', NULL, NULL, ?, ?)`
  ).run(a.id, company.id, a.foremanName, a.date, a.amount, a.reference, now, now);
  const pettyCashMethod = await mvId("PAYMENT_METHOD", "Petty Cash");
  const bankMethod = await mvId("PAYMENT_METHOD", "Bank Transfer");
  for (const e of TEST_PETTY_CASH.expenses) {
    await db.prepare(
      `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
         tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
         party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, NULL, ?, NULL, 0, ?, 'NON_VAT', ?, NULL, 0, ?, ?, ?, ?, ?, 'Seed expense — spec §7.1 example', NULL, NULL, ?, ?)`
    ).run(e.id, company.id, await mvId("EXPENSE_CATEGORY", e.category), e.date, e.amount, e.amount, pettyCashMethod, a.id, e.party, e.invoice, now, now);
  }
  const d = TEST_PETTY_CASH.directExpense;
  const vat = Math.round((d.base * d.vatRate) / 100 * 100) / 100;
  await db.prepare(
    `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
       tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
       party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, ?, NULL, 0, ?, 'VAT', ?, ?, ?, ?, ?, NULL, ?, ?, 'Seed direct payment — VAT example', NULL, NULL, ?, ?)`
  ).run(d.id, company.id, await mvId("EXPENSE_CATEGORY", d.category), d.date, d.base, d.vatRate, vat, d.base + vat, bankMethod, d.party, d.invoice, now, now);
  const g = TEST_PETTY_CASH.gaExpense;
  await db.prepare(
    `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
       tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
       party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, NULL, ?, 1, ?, 'NON_VAT', ?, NULL, 0, ?, ?, NULL, ?, ?, 'Seed Company G&A expense', NULL, NULL, ?, ?)`
  ).run(g.id, company.id, await mvId("GA_CATEGORY", g.gaCategory), g.date, g.amount, g.amount, bankMethod, g.party, g.invoice, now, now);
  // Worker advance paid from the allocation (Chunk 2 model, reused — not
  // duplicated). Dated Jan 2027, see the note above.
  const adv = TEST_PETTY_CASH.advance;
  const emp = await db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(adv.employeeCode) as { id: string } | undefined;
  if (emp) {
    await db.prepare(
      `INSERT OR IGNORE INTO employee_advances (id, employee_id, advance_date, amount, reason, reference, recovered_amount, status, recovered_in_run_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'Personal advance — paid from petty cash (seed)', ?, 0, 'OPEN', NULL, NULL, ?, ?)`
    ).run(adv.id, emp.id, adv.date, adv.amount, adv.reference, now, now);
    await db.prepare(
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
    run(...args: unknown[]): Promise<{ changes: number | bigint }>;
    get(...args: unknown[]): Promise<Record<string, unknown> | undefined>;
    all(...args: unknown[]): Promise<Record<string, unknown>[]>;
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
export async function seedHrTestData(db: SeedDatabase, now: string): Promise<void> {
  // Spec §5.2 example rules (Medical Certificate for all occupations is
  // seeded by the caller, as before — this adds the 9 examples, 18 total).
  for (const [occLabel, docLabel] of SPEC_RULES) {
    const occ = await db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(occLabel) as { id: string } | undefined;
    const doc = await db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(docLabel) as { id: string } | undefined;
    if (occ && doc) {
      await db.prepare(
        `INSERT OR IGNORE INTO occupation_requirements (id, occupation_id, document_type_id, required, notes, created_at)
         VALUES (?, ?, ?, 1, 'Spec §5.2 example — confirm with TAICON', ?)`
      ).run(`c-req-spec-${occLabel}`, occ.id, doc.id, now);
    }
  }

  // Test employees — only when the register is empty (real data added
  // later must never be wiped or duplicated by a re-seed).
  const count = await db.prepare("SELECT COUNT(*) AS n FROM employees").get() as { n: number };
  if (count.n > 0) return;
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const occId = async (label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type='OCCUPATION' AND label=?").get(label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed occupation missing: ${label}`);
    return row.id;
  };
  for (const e of TEST_EMPLOYEES) {
    await db.prepare(
      `INSERT OR IGNORE INTO employees (id, employee_code, full_name, arabic_name, father_name, date_of_birth, nationality,
        company_id, project_id, occupation_id, status, joining_date, iqama_number, passport_number, border_number,
        visa_number, insurance_number, bank_name, account_number, iban, saudi_contact, home_contact, email, photo_file_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      e.id, e.employeeCode, e.fullName, e.arabicName, e.fatherName, e.dateOfBirth, e.nationality,
      company.id, null, await occId(e.occupation), "WORKING", e.joiningDate, e.iqamaNumber, e.passportNumber,
      e.borderNumber, e.visaNumber, e.insuranceNumber, e.bankName, e.accountNumber, e.iban,
      e.saudiContact, e.homeContact, e.email, null, now, now
    );
  }
  for (const d of TEST_DOCUMENTS) {
    const emp = await db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(d.employeeCode) as { id: string } | undefined;
    const typeRow = await db.prepare("SELECT id FROM master_list_values WHERE type='DOCUMENT_TYPE' AND label=?").get(d.type) as { id: string } | undefined;
    if (!emp || !typeRow) continue;
    await db.prepare(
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

// Chunk 4 equipment seed (spec §9–§11, examples reproduced exactly).
// One rental vendor (Hail Heavy Equipment Rental), one rented crane and
// one company-owned Hilux, with December 2026 attendance that reproduces
// both spec worked examples:
//   - Rented crane: monthly rent SAR 57,000, 20 used days in Dec 2026 →
//     effective cost SAR 2,850 per used day (spec §10.1). Plus 2 idle days
//     and 1 breakdown day, so the monthly view shows all three counts.
//   - Owned Hilux: internal monthly cost SAR 30,000, 22 used days and
//     8 idle days in Dec 2026 → daily internal cost SAR 1,000, idle
//     expense SAR 8,000 (spec §11).
// Compliance documents show every expiry state as of Dec 2026: the
// crane's Operator TUV expires 2026-12-20 (Expiring Soon), the Hilux's
// Insurance expires 2026-12-10 (Urgent), the crane's Insurance expires
// 2027-06-01 (Normal).
// Vendor money (Dec 2026): one repair deduction SAR 4,000 (RECORDED) and
// one advance SAR 2,000 (2026-12-05). The December vendor account is
// therefore Gross 57,000 − applied 0 − prior advances 2,000 = SAR 55,000
// payable, paid 0, balance 55,000. The spec §10.3 September example
// (57,000 − 4,000 − 2,000 = 51,000) is reproduced by the Chunk 4 tests
// with September test data, not by the seed.
export const TEST_EQUIPMENT = {
  vendor: {
    id: "c-vendor-seed-1", name: "Hail Heavy Equipment Rental", contactPerson: "Khalid Al-Rashid",
    phone: "+966 55 444 5555", email: "rentals@hailheavy.example.com", address: "Hail Industrial City",
  },
  rented: {
    id: "c-eq-seed-1", code: "EQ-0001", type: "Crane", registrationNo: "CRN-130-01", capacity: "130T",
    make: "Liebherr", model: "LTM 1130-5.1", monthlyRate: 57000, vatRate: 15,
    operatorName: "Saleem Khan", operatorContact: "+966 55 666 7777", operatorIqama: "4567890123",
    operatorLicenceNo: "OP-TUV-2210", operatorLicenceExpiry: "2027-02-01",
  },
  owned: {
    id: "c-eq-seed-2", code: "EQ-0002", type: "Hilux", registrationNo: "HLX-204", capacity: "Pickup 4x4",
    make: "Toyota", model: "Hilux 2.8", internalMonthlyCost: 30000,
    operatorName: "Rajesh Kumar", operatorContact: "+966 55 333 4444", operatorIqama: "3456789012",
    operatorLicenceNo: "DL-55210", operatorLicenceExpiry: "2026-12-01",
  },
  // Attendance is seeded as day lists (1–31) per equipment for Dec 2026.
  attendance: {
    rentedUsed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
    rentedIdle: [21, 22],
    rentedDown: [23],
    ownedUsed: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22],
    ownedIdle: [23, 24, 25, 26, 27, 28, 29, 30],
  },
  documents: [
    { id: "c-eqdoc-seed-1", equipmentCode: "EQ-0001", type: "Operator TUV", number: "TUV-7781", issue: "2026-02-01", expiry: "2026-12-20" },
    { id: "c-eqdoc-seed-2", equipmentCode: "EQ-0001", type: "Insurance", number: "INS-CRN-01", issue: "2026-06-01", expiry: "2027-06-01" },
    { id: "c-eqdoc-seed-3", equipmentCode: "EQ-0002", type: "Insurance", number: "INS-HLX-02", issue: "2026-06-01", expiry: "2026-12-10" },
  ],
  deduction: { id: "c-vded-seed-1", date: "2026-12-03", amount: 4000, reason: "Hydraulic hose repair paid by TAICON", reference: "REP-2026-12-001" },
  advance: { id: "c-vadv-seed-1", date: "2026-12-05", amount: 2000, reason: "Advance against December rent", reference: "ADV-V-2026-12-001" },
} as const;

// Equipment status classification codes (spec §9.2). Written into the
// EQUIPMENT_STATUS Master Data values' `code` field where no code is set
// yet, so Chief Admin can re-classify a status later in Master Data and
// the seed never overwrites a manual change.
export const EQUIPMENT_STATUS_CODES: [string, string][] = [
  ["Present", "USED"],
  ["Absent", "IDLE"],
  ["Idle", "IDLE"],
  ["Breakdown", "DOWN"],
  ["Maintenance", "DOWN"],
  ["Not Joined", "OFF_HIRE"],
  ["Off-Hire", "OFF_HIRE"],
];

/**
 * Seed the Chunk 4 equipment test data. Idempotent: runs only when no
 * equipment exists yet. Called by BOTH seed paths (lib/db.ts seedIfEmpty
 * and lib/seed.ts), after seedFinanceData, so local and live seeds agree
 * — the same shared-source rule as Chunks 1–3. The status-code fill runs
 * every time (it only touches values with no code set).
 */
export async function seedEquipmentData(db: SeedDatabase, now: string): Promise<void> {
  for (const [label, code] of EQUIPMENT_STATUS_CODES) {
    await db.prepare(
      "UPDATE master_list_values SET code = ? WHERE type = 'EQUIPMENT_STATUS' AND label = ? AND (code IS NULL OR code = '')"
    ).run(code, label);
  }
  const count = await db.prepare("SELECT COUNT(*) AS n FROM equipment").get() as { n: number };
  if (count.n > 0) return;
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = async (type: string, label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const v = TEST_EQUIPMENT.vendor;
  await db.prepare(
    `INSERT OR IGNORE INTO vendors (id, company_id, name, contact_person, phone, email, address, notes, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'Seed vendor — Chunk 4', 1, NULL, ?, ?)`
  ).run(v.id, company.id, v.name, v.contactPerson, v.phone, v.email, v.address, now, now);
  const r = TEST_EQUIPMENT.rented;
  await db.prepare(
    `INSERT OR IGNORE INTO equipment (id, equipment_code, company_id, project_id, vendor_id, ownership, type_id,
       registration_no, capacity, make, model, operator_name, operator_contact, operator_iqama,
       operator_licence_no, operator_licence_expiry, rate_basis, monthly_rate, daily_rate, internal_monthly_cost,
       vat_rate, external_rental, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, NULL, ?, 'RENTAL', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MONTHLY', ?, NULL, NULL, ?, 0, 1, NULL, ?, ?)`
  ).run(
    r.id, r.code, company.id, v.id, await mvId("EQUIPMENT_TYPE", r.type), r.registrationNo, r.capacity,
    r.make, r.model, r.operatorName, r.operatorContact, r.operatorIqama, r.operatorLicenceNo,
    r.operatorLicenceExpiry, r.monthlyRate, r.vatRate, now, now
  );
  const o = TEST_EQUIPMENT.owned;
  await db.prepare(
    `INSERT OR IGNORE INTO equipment (id, equipment_code, company_id, project_id, vendor_id, ownership, type_id,
       registration_no, capacity, make, model, operator_name, operator_contact, operator_iqama,
       operator_licence_no, operator_licence_expiry, rate_basis, monthly_rate, daily_rate, internal_monthly_cost,
       vat_rate, external_rental, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, NULL, NULL, 'COMPANY_OWNED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'MONTHLY', NULL, NULL, ?, NULL, 0, 1, NULL, ?, ?)`
  ).run(
    o.id, o.code, company.id, await mvId("EQUIPMENT_TYPE", o.type), o.registrationNo, o.capacity,
    o.make, o.model, o.operatorName, o.operatorContact, o.operatorIqama, o.operatorLicenceNo,
    o.operatorLicenceExpiry, o.internalMonthlyCost, now, now
  );
  // Company-level allocation rows (project NULL) so the allocation
  // history starts at the seed date, the same pattern as employees.
  for (const eqId of [r.id, o.id]) {
    await db.prepare(
      `INSERT OR IGNORE INTO equipment_allocations (id, equipment_id, project_id, allocated_from, allocated_to, notes, created_by_id, created_at)
       VALUES (?, ?, NULL, '2026-12-01', NULL, 'Seed allocation — company level', NULL, ?)`
    ).run(`c-eqalloc-seed-${eqId === r.id ? "1" : "2"}`, eqId, now);
  }
  // December 2026 attendance: Present = used, Idle = idle, Breakdown = down.
  const statusId = async (label: string): Promise<string> => await mvId("EQUIPMENT_STATUS", label);
  const att = TEST_EQUIPMENT.attendance;
  let n = 0;
  const insertAtt = async (eqId: string, day: number, status: string) => {
    n += 1;
    await db.prepare(
      `INSERT OR IGNORE INTO equipment_attendance (id, equipment_id, project_id, work_date, status_id, comment, entered_by_id, created_at, updated_at)
       VALUES (?, ?, NULL, ?, ?, NULL, NULL, ?, ?)`
    ).run(`c-eqatt-seed-${n}`, eqId, `2026-12-${String(day).padStart(2, "0")}`, await statusId(status), now, now);
  };
  for (const d of att.rentedUsed) await insertAtt(r.id, d, "Present");
  for (const d of att.rentedIdle) await insertAtt(r.id, d, "Idle");
  for (const d of att.rentedDown) await insertAtt(r.id, d, "Breakdown");
  for (const d of att.ownedUsed) await insertAtt(o.id, d, "Present");
  for (const d of att.ownedIdle) await insertAtt(o.id, d, "Idle");
  // Compliance documents (Chunk 1 expiry engine, 30-day alerts).
  for (const d of TEST_EQUIPMENT.documents) {
    const eqId = d.equipmentCode === "EQ-0001" ? r.id : o.id;
    await db.prepare(
      `INSERT OR IGNORE INTO equipment_documents (id, equipment_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, NULL, ?, ?)`
    ).run(d.id, eqId, await mvId("DOCUMENT_TYPE", d.type), d.number, d.issue, d.expiry, now, now);
  }
  // Vendor repair deduction (RECORDED) + vendor advance (Dec 2026).
  const ded = TEST_EQUIPMENT.deduction;
  await db.prepare(
    `INSERT OR IGNORE INTO vendor_deductions (id, vendor_id, equipment_id, deduction_date, amount, applied_amount, reason, reference, status, cancel_reason, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, 'RECORDED', NULL, NULL, ?, ?)`
  ).run(ded.id, v.id, r.id, ded.date, ded.amount, ded.reason, ded.reference, now, now);
  const adv = TEST_EQUIPMENT.advance;
  await db.prepare(
    `INSERT OR IGNORE INTO vendor_advances (id, vendor_id, advance_date, amount, reason, reference, applied_in_month, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
  ).run(adv.id, v.id, adv.date, adv.amount, adv.reason, adv.reference, now, now);
}

// Chunk 5 inventory seed (spec §12).
// One store ("Hail Store" — the name the live Stock page uses), three PPE
// items with variants and re-issue intervals, three receipts, two issues
// and one Good return, so the stock register, holdings and low-stock alert
// all show real numbers from the seed:
//   - Safety Shoes Size 43: received 20, issued 2, returned Good 1 →
//     balance 19 (min. stock 10 — not low). The receipt is the spec §12
//     example exactly: 20 × SAR 250 = SAR 5,000 PPE purchase = SAR 5,000
//     expense (linked expense c-exp-inv-seed-1) + stock increase.
//   - Safety Helmet White: received 10, issued 1 → balance 9 (min. 5).
//   - Work Uniform L: received 5, issued 0 → balance 5, below the min.
//     stock of 10 — the seeded low-stock row.
//   - Holdings: EMP-0001 holds 1 × Safety Shoes Size 43 (issued 2,
//     returned Good 1); EMP-0002 holds 1 × Safety Helmet White.
// The three linked expenses add SAR 6,500 to the Chunk 3 expense baseline
// (5 seed expenses → 8). Chunk 3's test assertions were updated for this.
export const TEST_INVENTORY = {
  store: { id: "c-store-seed-1", name: "Hail Store", location: "Hail" },
  items: [
    {
      id: "c-item-seed-1", name: "Safety Shoes", category: "PPE", unit: "Pair",
      description: "Steel-toe safety shoes", minStock: 10, reissueIntervalDays: 180,
      variants: ["Size 42", "Size 43", "Size 44"],
    },
    {
      id: "c-item-seed-2", name: "Safety Helmet", category: "PPE", unit: "Piece",
      description: "Safety helmet, white", minStock: 5, reissueIntervalDays: 365,
      variants: ["White"],
    },
    {
      id: "c-item-seed-3", name: "Work Uniform", category: "PPE", unit: "Set",
      description: "Work uniform set", minStock: 10, reissueIntervalDays: 120,
      variants: ["M", "L", "XL"],
    },
  ],
  receipts: [
    { id: "c-invrec-seed-1", expenseId: "c-exp-inv-seed-1", item: "Safety Shoes", variant: "Size 43", date: "2026-12-02", quantity: 20, unitCost: 250, reference: "PO-2026-12-001" },
    { id: "c-invrec-seed-2", expenseId: "c-exp-inv-seed-2", item: "Safety Helmet", variant: "White", date: "2026-12-03", quantity: 10, unitCost: 60, reference: "PO-2026-12-002" },
    { id: "c-invrec-seed-3", expenseId: "c-exp-inv-seed-3", item: "Work Uniform", variant: "L", date: "2026-12-04", quantity: 5, unitCost: 180, reference: "PO-2026-12-003" },
  ],
  issues: [
    { id: "c-inviss-seed-1", employeeCode: "EMP-0001", item: "Safety Shoes", variant: "Size 43", date: "2026-12-05", quantity: 2, remarks: "New joiner kit" },
    { id: "c-inviss-seed-2", employeeCode: "EMP-0002", item: "Safety Helmet", variant: "White", date: "2026-12-06", quantity: 1, remarks: "Replacement helmet" },
  ],
  returns: [
    { id: "c-invret-seed-1", employeeCode: "EMP-0001", item: "Safety Shoes", variant: "Size 43", date: "2026-12-06", quantity: 1, condition: "GOOD", remarks: "Wrong size exchanged" },
  ],
} as const;

/**
 * Seed the Chunk 5 inventory test data. Idempotent: runs only when no
 * inventory item exists yet. Called by BOTH seed paths (lib/db.ts
 * seedIfEmpty and lib/seed.ts), after seedEquipmentData, so local and
 * live seeds agree — the same shared-source rule as Chunks 1–4.
 */
export async function seedInventoryData(db: SeedDatabase, now: string): Promise<void> {
  const count = await db.prepare("SELECT COUNT(*) AS n FROM inventory_items").get() as { n: number };
  if (count.n > 0) return;
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = async (type: string, label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const s = TEST_INVENTORY.store;
  await db.prepare(
    `INSERT OR IGNORE INTO inventory_stores (id, company_id, project_id, name, location, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, 1, NULL, ?, ?)`
  ).run(s.id, company.id, s.name, s.location, now, now);
  const itemIdByName = new Map<string, string>();
  const variantIdByKey = new Map<string, string>();
  for (const item of TEST_INVENTORY.items) {
    await db.prepare(
      `INSERT OR IGNORE INTO inventory_items (id, company_id, name, category_id, unit_id, description, min_stock, reissue_interval_days, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, NULL, ?, ?)`
    ).run(item.id, company.id, item.name, await mvId("INVENTORY_CATEGORY", item.category), await mvId("UNIT", item.unit), item.description, item.minStock, item.reissueIntervalDays, now, now);
    itemIdByName.set(item.name, item.id);
    for (let i = 0; i < item.variants.length; i++) {
      const label = item.variants[i];
      const vid = `c-var-seed-${item.id.slice(-1)}-${i + 1}`;
      await db.prepare(
        `INSERT OR IGNORE INTO item_variants (id, item_id, label, is_active, created_by_id, created_at, updated_at)
         VALUES (?, ?, ?, 1, NULL, ?, ?)`
      ).run(vid, item.id, label, now, now);
      variantIdByKey.set(`${item.name}|${label}`, vid);
    }
  }
  // Linked Chunk 3 expenses first (receipts reference them): one expense
  // per receipt, Non-VAT, Bank Transfer, category Safety — the purchase is
  // an expense immediately (spec §12).
  const safetyCat = await mvId("EXPENSE_CATEGORY", "Safety");
  const bankMethod = await mvId("PAYMENT_METHOD", "Bank Transfer");
  for (const r of TEST_INVENTORY.receipts) {
    const total = r.quantity * r.unitCost;
    await db.prepare(
      `INSERT OR IGNORE INTO expenses (id, company_id, project_id, category_id, ga_category_id, is_g_and_a, expense_date,
         tax_type, base_amount, vat_rate, vat_amount, total_amount, payment_method_id, petty_cash_allocation_id,
         party, invoice_no, notes, receipt_file_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, NULL, ?, NULL, 0, ?, 'NON_VAT', ?, NULL, 0, ?, ?, NULL, ?, ?, ?, NULL, NULL, ?, ?)`
    ).run(
      r.expenseId, company.id, safetyCat, r.date, total, total, bankMethod,
      `${r.item} supplier`, r.reference, `Inventory purchase — ${r.item} (${r.variant}) × ${r.quantity} received into Hail Store (seed)`, now, now
    );
    await db.prepare(
      `INSERT OR IGNORE INTO inventory_receipts (id, store_id, item_id, variant_id, receipt_date, quantity, unit_cost, total_cost, expense_id, reference, remarks, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Seed receipt — spec §12 example', NULL, ?, ?)`
    ).run(
      r.id, s.id, itemIdByName.get(r.item), variantIdByKey.get(`${r.item}|${r.variant}`),
      r.date, r.quantity, r.unitCost, total, r.expenseId, r.reference, now, now
    );
  }
  for (const iss of TEST_INVENTORY.issues) {
    const emp = await db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(iss.employeeCode) as { id: string } | undefined;
    if (!emp) continue;
    await db.prepare(
      `INSERT OR IGNORE INTO inventory_issues (id, employee_id, store_id, item_id, variant_id, issue_date, quantity, remarks, early_issue, approved_by_id, approved_at, approval_note, deduction_id, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, NULL, ?, ?)`
    ).run(
      iss.id, emp.id, s.id, itemIdByName.get(iss.item), variantIdByKey.get(`${iss.item}|${iss.variant}`),
      iss.date, iss.quantity, iss.remarks, now, now
    );
  }
  for (const ret of TEST_INVENTORY.returns) {
    const emp = await db.prepare("SELECT id FROM employees WHERE employee_code = ?").get(ret.employeeCode) as { id: string } | undefined;
    if (!emp) continue;
    await db.prepare(
      `INSERT OR IGNORE INTO inventory_returns (id, employee_id, store_id, item_id, variant_id, return_date, quantity, condition, remarks, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(
      ret.id, emp.id, s.id, itemIdByName.get(ret.item), variantIdByKey.get(`${ret.item}|${ret.variant}`),
      ret.date, ret.quantity, ret.condition, ret.remarks, now, now
    );
  }
}

// Chunk 7 ledger seed (spec §8/§14, §4).
// No transactions are invented — the ledger/P&L compute from the
// Chunks 2–6 seed data. Only two budgets and one company document are
// seeded, so the Budgets and Company Documents pages show real data:
//   - Diesel budget SAR 1,000 for Dec 2026 (actual SAR 1,500 — over
//     budget by SAR 500, the seeded petty-cash Diesel expense).
//   - Grocery budget SAR 1,000 for Dec 2026 (actual SAR 800 — under
//     budget by SAR 200, the seeded petty-cash Grocery expense).
//   - TAICON Commercial Registration (CR) 1010123456, issued 2025-06-01,
//     expiring 2027-06-01 (Normal — more than 30 days away in Dec 2026).
export const TEST_LEDGER = {
  budgets: [
    { id: "c-budget-seed-1", category: "Diesel", month: "2026-12", amount: 1000 },
    { id: "c-budget-seed-2", category: "Grocery", month: "2026-12", amount: 1000 },
  ],
  companyDocument: {
    id: "c-compdoc-seed-1", type: "CR", number: "1010123456",
    issue: "2025-06-01", expiry: "2027-06-01",
  },
} as const;

/**
 * Seed the Chunk 7 budgets and company document. Idempotent: budgets
 * are inserted only when no budget exists yet, the document only when
 * no company document exists yet. Called by BOTH seed paths (lib/db.ts
 * seedIfEmpty and lib/seed.ts), after seedStructuresData, so local and
 * live seeds agree — the same shared-source rule as Chunks 1–6.
 */
export async function seedLedgerData(db: SeedDatabase, now: string): Promise<void> {
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = async (type: string, label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const budgetCount = await db.prepare("SELECT COUNT(*) AS n FROM budgets").get() as { n: number };
  if (budgetCount.n === 0) {
    for (const b of TEST_LEDGER.budgets) {
      await db.prepare(
        `INSERT OR IGNORE INTO budgets (id, company_id, project_id, category_id, month, amount, created_by_id, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, NULL, ?, ?)`
      ).run(b.id, company.id, await mvId("EXPENSE_CATEGORY", b.category), b.month, b.amount, now, now);
    }
  }
  const docCount = await db.prepare("SELECT COUNT(*) AS n FROM company_documents").get() as { n: number };
  if (docCount.n === 0) {
    const d = TEST_LEDGER.companyDocument;
    await db.prepare(
      `INSERT OR IGNORE INTO company_documents (id, company_id, document_type_id, document_number, issue_date, expiry_date, file_id, is_active, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, NULL, ?, ?)`
    ).run(d.id, company.id, await mvId("DOCUMENT_TYPE", d.type), d.number, d.issue, d.expiry, now, now);
  }
}

// The WORK_COMPONENT Master Data weights are the configurable phase
// weights (tonnes) — set here only where no weight is set yet, so a
// manual change by Chief Admin in Master Data is never overwritten:
//   Base Erection 12 t, Upper Erection 18 t, Tightening 2 t.
// One structure, Tower 124 (Tower, TAICON, company level — no projects
// are seeded yet, location Hail, total weight 32 t = 12 + 18 + 2):
//   - Base Erection: planned 12 t, progress COMPLETE 2026-12-05.
//   - Upper Erection: planned 18 t, progress PARTIALLY_COMPLETE 2026-12-06.
//   - Tightening: planned 2 t, no progress entry yet → Not Started.
//   - Overall status is therefore Partially Complete (derived).
//   - Claim: SAR 25,000 received 2026-12-06 for the completed base
//     portion, recorded against Tower 124 → Base Erection. The tower is
//     NOT marked fully complete — payment creates revenue, not progress.
// (Dates moved from 08/10/09 Dec to 05/06/06 Dec by the 6 Dec 2026
// live-check fix so no seed event is dated after "today", 06 Dec 2026;
// amounts and the spec §13 example are unchanged.)
export const TEST_STRUCTURES = {
  componentWeights: [
    { label: "Base Erection", weight: 12 },
    { label: "Upper Erection", weight: 18 },
    { label: "Tightening", weight: 2 },
  ],
  structure: {
    id: "c-struct-seed-1", reference: "Tower 124", type: "Tower",
    location: "Hail", totalWeight: 32,
    components: [
      { label: "Base Erection", plannedWeight: 12 },
      { label: "Upper Erection", plannedWeight: 18 },
      { label: "Tightening", plannedWeight: 2 },
    ],
  },
  progress: [
    { id: "c-structprog-seed-1", component: "Base Erection", date: "2026-12-05", status: "COMPLETE", note: "Base erection finished" },
    { id: "c-structprog-seed-2", component: "Upper Erection", date: "2026-12-06", status: "PARTIALLY_COMPLETE", note: "Upper erection in progress" },
  ],
  claim: {
    id: "c-claim-seed-1", component: "Base Erection", date: "2026-12-06", amount: 25000,
    description: "Payment received for the completed base erection portion",
    reference: "CLM-2026-12-001",
  },
} as const;

/**
 * Seed the Chunk 6 structures test data. Idempotent: the component-weight
 * fill runs every time (only values with no weight set are touched); the
 * structure, progress entries and claim are inserted only when no
 * structure exists yet. Called by BOTH seed paths (lib/db.ts seedIfEmpty
 * and lib/seed.ts), after seedInventoryData, so local and live seeds
 * agree — the same shared-source rule as Chunks 1–5.
 */
export async function seedStructuresData(db: SeedDatabase, now: string): Promise<void> {
  for (const c of TEST_STRUCTURES.componentWeights) {
    await db.prepare(
      "UPDATE master_list_values SET weight = ? WHERE type = 'WORK_COMPONENT' AND label = ? AND weight IS NULL"
    ).run(c.weight, c.label);
  }
  const count = await db.prepare("SELECT COUNT(*) AS n FROM structures").get() as { n: number };
  if (count.n > 0) return;
  const company = await db.prepare("SELECT id FROM companies WHERE name = 'TAICON'").get() as { id: string } | undefined;
  if (!company) return;
  const mvId = async (type: string, label: string): Promise<string> => {
    const row = await db.prepare("SELECT id FROM master_list_values WHERE type=? AND label=?").get(type, label) as { id: string } | undefined;
    if (!row) throw new Error(`Seed master value missing: ${type} / ${label}`);
    return row.id;
  };
  const s = TEST_STRUCTURES.structure;
  await db.prepare(
    `INSERT OR IGNORE INTO structures (id, reference, type_id, company_id, project_id, location, total_weight, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, ?, ?, 1, NULL, ?, ?)`
  ).run(s.id, s.reference, await mvId("STRUCTURE_TYPE", s.type), company.id, s.location, s.totalWeight, now, now);
  const componentIdByLabel = new Map<string, string>();
  for (const c of s.components) {
    const componentId = await mvId("WORK_COMPONENT", c.label);
    componentIdByLabel.set(c.label, componentId);
    await db.prepare(
      `INSERT OR IGNORE INTO structure_components (id, structure_id, component_id, planned_weight, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, ?, ?)`
    ).run(`c-structcomp-seed-${c.label.replace(/[^A-Za-z]/g, "").toLowerCase()}`, s.id, componentId, c.plannedWeight, now, now);
  }
  for (const p of TEST_STRUCTURES.progress) {
    await db.prepare(
      `INSERT OR IGNORE INTO structure_progress_entries (id, structure_id, component_id, progress_date, status, note, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    ).run(p.id, s.id, componentIdByLabel.get(p.component), p.date, p.status, p.note, now, now);
  }
  const cl = TEST_STRUCTURES.claim;
  await db.prepare(
    `INSERT OR IGNORE INTO structure_claims (id, structure_id, component_id, claim_date, amount, description, reference, attachment_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)`
  ).run(cl.id, s.id, componentIdByLabel.get(cl.component), cl.date, cl.amount, cl.description, cl.reference, now, now);
}
