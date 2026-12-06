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
export const SEED_USERS = [
  { id: "u-chief-admin", fullName: "Chief Admin", username: "chief.admin", role: "CHIEF_ADMIN", password: "Taicon2026!" },
  { id: "u-hr-manager", fullName: "HR Manager", username: "hr.manager", role: "HR", password: "Taicon2026!" },
  { id: "u-finance-manager", fullName: "Finance Manager", username: "finance.manager", role: "FINANCE", password: "Taicon2026!" },
  { id: "u-site-admin", fullName: "Site Admin", username: "site.admin", role: "ADMIN", password: "Taicon2026!" },
] as const;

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
