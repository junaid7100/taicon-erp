// Chunk 0 DDL, bundled as a string so it works on serverless hosts
// where the .sql file may not be present at runtime (e.g. Vercel).
// Canonical copy: lib/db/migrations/001.sql — keep both in sync.
// Mirrors prisma/schema.prisma exactly (SQLite dialect).
export const MIGRATION_SQL = `-- Chunk 0 DDL — mirrors prisma/schema.prisma exactly (SQLite dialect).
-- PostgreSQL switch: same tables/columns, SERIAL/UUID ids and timestamptz.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  full_name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('HR','FINANCE','ADMIN','CHIEF_ADMIN')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEACTIVATED')),
  password_status TEXT NOT NULL DEFAULT 'TEMPORARY' CHECK (password_status IN ('TEMPORARY','ACTIVE')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  legal_name TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ON_HOLD','COMPLETED','INACTIVE')),
  bank_info TEXT,
  tax_info TEXT,
  registration_info TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  location TEXT,
  start_date TEXT,
  scope TEXT,
  main_contractor TEXT,
  contract_no TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','ON_HOLD','COMPLETED','INACTIVE')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_projects_company ON projects(company_id);

CREATE TABLE IF NOT EXISTS master_list_values (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN ('OCCUPATION','EQUIPMENT_TYPE','EQUIPMENT_STATUS','EXPENSE_CATEGORY','DUTY_TYPE','DOCUMENT_TYPE','INVENTORY_CATEGORY','STRUCTURE_TYPE','WORK_COMPONENT','UNIT','PAYMENT_METHOD','DEDUCTION_TYPE','GA_CATEGORY')),
  label TEXT NOT NULL,
  code TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  weight REAL,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(type, label)
);
CREATE INDEX IF NOT EXISTS idx_master_type_active ON master_list_values(type, is_active);

CREATE TABLE IF NOT EXISTS occupation_requirements (
  id TEXT PRIMARY KEY,
  occupation_id TEXT NOT NULL REFERENCES master_list_values(id),
  document_type_id TEXT NOT NULL REFERENCES master_list_values(id),
  required INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(occupation_id, document_type_id)
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT REFERENCES users(id),
  actor_name TEXT NOT NULL,
  actor_username TEXT,
  action TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT,
  summary TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_events(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_record_type ON audit_events(record_type);
CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_events(action);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_events(created_at);

CREATE TABLE IF NOT EXISTS approval_requests (
  id TEXT PRIMARY KEY,
  record_type TEXT NOT NULL,
  record_id TEXT NOT NULL,
  field TEXT,
  old_value TEXT,
  new_value TEXT,
  reason TEXT NOT NULL,
  requested_by_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  decided_by_id TEXT REFERENCES users(id),
  decided_at TEXT,
  decision_reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_approval_status ON approval_requests(status);
CREATE INDEX IF NOT EXISTS idx_approval_record ON approval_requests(record_type, record_id);

CREATE TABLE IF NOT EXISTS file_assets (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  storage_key TEXT NOT NULL UNIQUE,
  uploaded_by_id TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_file_owner ON file_assets(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_file_sha ON file_assets(sha256);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS config_values (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Chunk 1 DDL — HR (spec §5.1–§5.3). Mirrors prisma/schema.prisma exactly.
CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  employee_code TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  arabic_name TEXT,
  father_name TEXT,
  date_of_birth TEXT,
  nationality TEXT,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  occupation_id TEXT NOT NULL REFERENCES master_list_values(id),
  status TEXT NOT NULL DEFAULT 'WORKING' CHECK (status IN ('WORKING','VACATION','REJOINING','EXIT')),
  joining_date TEXT,
  iqama_number TEXT,
  passport_number TEXT,
  border_number TEXT,
  visa_number TEXT,
  insurance_number TEXT,
  bank_name TEXT,
  account_number TEXT,
  iban TEXT,
  saudi_contact TEXT,
  home_contact TEXT,
  email TEXT,
  photo_file_id TEXT REFERENCES file_assets(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_emp_company ON employees(company_id);
CREATE INDEX IF NOT EXISTS idx_emp_occupation ON employees(occupation_id);
CREATE INDEX IF NOT EXISTS idx_emp_status ON employees(status);

CREATE TABLE IF NOT EXISTS employee_documents (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  document_type_id TEXT NOT NULL REFERENCES master_list_values(id),
  document_number TEXT,
  issue_date TEXT,
  expiry_date TEXT,
  file_id TEXT REFERENCES file_assets(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_empdoc_employee ON employee_documents(employee_id);
CREATE INDEX IF NOT EXISTS idx_empdoc_type ON employee_documents(document_type_id);
CREATE INDEX IF NOT EXISTS idx_empdoc_expiry ON employee_documents(expiry_date);

CREATE TABLE IF NOT EXISTS employee_history (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  event_type TEXT NOT NULL,
  summary TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT,
  actor_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_emphist_employee ON employee_history(employee_id);

-- Chunk 2 DDL — Attendance + Payroll (spec §6). Mirrors prisma/schema.prisma exactly.
CREATE TABLE IF NOT EXISTS salary_profiles (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL UNIQUE REFERENCES employees(id),
  base_salary REAL NOT NULL CHECK (base_salary >= 0),
  effective_from TEXT,
  updated_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_salary_employee ON salary_profiles(employee_id);

CREATE TABLE IF NOT EXISTS employee_attendance (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  project_id TEXT REFERENCES projects(id),
  work_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('PRESENT','ABSENT')),
  overtime_hours REAL NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
  friday_duty INTEGER NOT NULL DEFAULT 0 CHECK (friday_duty IN (0,1)),
  watchman_duty INTEGER NOT NULL DEFAULT 0 CHECK (watchman_duty IN (0,1)),
  watchman_double INTEGER NOT NULL DEFAULT 0 CHECK (watchman_double IN (0,1)),
  overtime_amount REAL CHECK (overtime_amount IS NULL OR overtime_amount >= 0),
  friday_amount REAL CHECK (friday_amount IS NULL OR friday_amount >= 0),
  watchman_amount REAL CHECK (watchman_amount IS NULL OR watchman_amount >= 0),
  comment TEXT,
  entered_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_att_unique ON employee_attendance(employee_id, work_date, COALESCE(project_id, ''));
CREATE INDEX IF NOT EXISTS idx_att_employee_date ON employee_attendance(employee_id, work_date);
CREATE INDEX IF NOT EXISTS idx_att_project_date ON employee_attendance(project_id, work_date);

CREATE TABLE IF NOT EXISTS employee_advances (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  advance_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT,
  reference TEXT,
  recovered_amount REAL NOT NULL DEFAULT 0 CHECK (recovered_amount >= 0),
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','PARTIALLY_RECOVERED','RECOVERED')),
  recovered_in_run_id TEXT REFERENCES payroll_runs(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_adv_employee ON employee_advances(employee_id);
CREATE INDEX IF NOT EXISTS idx_adv_status ON employee_advances(status);

CREATE TABLE IF NOT EXISTS employee_deductions (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  deduction_type_id TEXT REFERENCES master_list_values(id),
  deduction_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT,
  reference TEXT,
  applied_in_run_id TEXT REFERENCES payroll_runs(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ded_employee ON employee_deductions(employee_id);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  year INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','FINAL')),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_run_period ON payroll_runs(company_id, month, year);

CREATE TABLE IF NOT EXISTS payroll_lines (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES payroll_runs(id),
  employee_id TEXT NOT NULL REFERENCES employees(id),
  base_salary REAL NOT NULL DEFAULT 0,
  present_days INTEGER NOT NULL DEFAULT 0,
  absent_days INTEGER NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  overtime_amount REAL NOT NULL DEFAULT 0,
  friday_duties INTEGER NOT NULL DEFAULT 0,
  friday_amount REAL NOT NULL DEFAULT 0,
  watchman_duties INTEGER NOT NULL DEFAULT 0,
  watchman_double_days INTEGER NOT NULL DEFAULT 0,
  watchman_amount REAL NOT NULL DEFAULT 0,
  absence_deduction REAL NOT NULL DEFAULT 0,
  advance_recovery REAL NOT NULL DEFAULT 0,
  other_deductions REAL NOT NULL DEFAULT 0,
  net_salary REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payroll_line_unique ON payroll_lines(run_id, employee_id);
CREATE INDEX IF NOT EXISTS idx_payroll_line_employee ON payroll_lines(employee_id);

-- Chunk 3 DDL — petty cash, expenses (incl. Company G&A), petty-cash
-- advance links (spec §7). Mirrors prisma/schema.prisma exactly.
CREATE TABLE IF NOT EXISTS petty_cash_allocations (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  foreman_name TEXT NOT NULL,
  allocation_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  reference TEXT,
  notes TEXT,
  attachment_file_id TEXT REFERENCES file_assets(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pc_alloc_company ON petty_cash_allocations(company_id);
CREATE INDEX IF NOT EXISTS idx_pc_alloc_project ON petty_cash_allocations(project_id);
CREATE INDEX IF NOT EXISTS idx_pc_alloc_date ON petty_cash_allocations(allocation_date);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  category_id TEXT REFERENCES master_list_values(id),
  ga_category_id TEXT REFERENCES master_list_values(id),
  is_g_and_a INTEGER NOT NULL DEFAULT 0 CHECK (is_g_and_a IN (0,1)),
  expense_date TEXT NOT NULL,
  tax_type TEXT NOT NULL DEFAULT 'NON_VAT' CHECK (tax_type IN ('VAT','NON_VAT')),
  base_amount REAL NOT NULL CHECK (base_amount >= 0),
  vat_rate REAL CHECK (vat_rate IS NULL OR vat_rate >= 0),
  vat_amount REAL NOT NULL DEFAULT 0 CHECK (vat_amount >= 0),
  total_amount REAL NOT NULL CHECK (total_amount >= 0),
  payment_method_id TEXT NOT NULL REFERENCES master_list_values(id),
  petty_cash_allocation_id TEXT REFERENCES petty_cash_allocations(id),
  party TEXT,
  invoice_no TEXT,
  notes TEXT,
  receipt_file_id TEXT REFERENCES file_assets(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((is_g_and_a = 0 AND category_id IS NOT NULL AND ga_category_id IS NULL) OR (is_g_and_a = 1 AND ga_category_id IS NOT NULL AND category_id IS NULL AND project_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_exp_company ON expenses(company_id);
CREATE INDEX IF NOT EXISTS idx_exp_project ON expenses(project_id);
CREATE INDEX IF NOT EXISTS idx_exp_category ON expenses(category_id);
CREATE INDEX IF NOT EXISTS idx_exp_ga_category ON expenses(ga_category_id);
CREATE INDEX IF NOT EXISTS idx_exp_date ON expenses(expense_date);
CREATE INDEX IF NOT EXISTS idx_exp_pc_alloc ON expenses(petty_cash_allocation_id);

CREATE TABLE IF NOT EXISTS petty_cash_advance_links (
  id TEXT PRIMARY KEY,
  allocation_id TEXT NOT NULL REFERENCES petty_cash_allocations(id),
  advance_id TEXT NOT NULL UNIQUE REFERENCES employee_advances(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_pc_adv_link_alloc ON petty_cash_advance_links(allocation_id);

-- Chunk 4 DDL — equipment register, attendance, timesheets, vendors
-- (spec §9–§11). Mirrors prisma/schema.prisma (Chunk 4 models).
CREATE TABLE IF NOT EXISTS vendors (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  contact_person TEXT,
  phone TEXT,
  email TEXT,
  address TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vendor_company ON vendors(company_id);

CREATE TABLE IF NOT EXISTS equipment (
  id TEXT PRIMARY KEY,
  equipment_code TEXT NOT NULL UNIQUE,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  vendor_id TEXT REFERENCES vendors(id),
  ownership TEXT NOT NULL CHECK (ownership IN ('RENTAL','COMPANY_OWNED')),
  type_id TEXT NOT NULL REFERENCES master_list_values(id),
  registration_no TEXT,
  capacity TEXT,
  make TEXT,
  model TEXT,
  operator_name TEXT,
  operator_contact TEXT,
  operator_iqama TEXT,
  operator_licence_no TEXT,
  operator_licence_expiry TEXT,
  rate_basis TEXT NOT NULL CHECK (rate_basis IN ('MONTHLY','DAILY')),
  monthly_rate REAL CHECK (monthly_rate IS NULL OR monthly_rate >= 0),
  daily_rate REAL CHECK (daily_rate IS NULL OR daily_rate >= 0),
  internal_monthly_cost REAL CHECK (internal_monthly_cost IS NULL OR internal_monthly_cost >= 0),
  vat_rate REAL CHECK (vat_rate IS NULL OR vat_rate >= 0),
  external_rental INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK ((ownership = 'RENTAL' AND vendor_id IS NOT NULL) OR (ownership = 'COMPANY_OWNED' AND vendor_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_eq_company ON equipment(company_id);
CREATE INDEX IF NOT EXISTS idx_eq_project ON equipment(project_id);
CREATE INDEX IF NOT EXISTS idx_eq_vendor ON equipment(vendor_id);
CREATE INDEX IF NOT EXISTS idx_eq_type ON equipment(type_id);

CREATE TABLE IF NOT EXISTS equipment_allocations (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipment(id),
  project_id TEXT REFERENCES projects(id),
  allocated_from TEXT NOT NULL,
  allocated_to TEXT,
  notes TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_eq_alloc_eq ON equipment_allocations(equipment_id);
CREATE INDEX IF NOT EXISTS idx_eq_alloc_project ON equipment_allocations(project_id);

CREATE TABLE IF NOT EXISTS equipment_documents (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipment(id),
  document_type_id TEXT NOT NULL REFERENCES master_list_values(id),
  document_number TEXT,
  issue_date TEXT,
  expiry_date TEXT,
  file_id TEXT REFERENCES file_assets(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_eq_doc_eq ON equipment_documents(equipment_id);
CREATE INDEX IF NOT EXISTS idx_eq_doc_type ON equipment_documents(document_type_id);
CREATE INDEX IF NOT EXISTS idx_eq_doc_expiry ON equipment_documents(expiry_date);

CREATE TABLE IF NOT EXISTS equipment_attendance (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipment(id),
  project_id TEXT REFERENCES projects(id),
  work_date TEXT NOT NULL,
  status_id TEXT NOT NULL REFERENCES master_list_values(id),
  comment TEXT,
  entered_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_eq_att_unique ON equipment_attendance(equipment_id, work_date, COALESCE(project_id, ''));
CREATE INDEX IF NOT EXISTS idx_eq_att_eq_date ON equipment_attendance(equipment_id, work_date);
CREATE INDEX IF NOT EXISTS idx_eq_att_proj_date ON equipment_attendance(project_id, work_date);

CREATE TABLE IF NOT EXISTS equipment_timesheets (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipment(id),
  month TEXT NOT NULL,
  used_days INTEGER NOT NULL DEFAULT 0,
  idle_days INTEGER NOT NULL DEFAULT 0,
  down_days INTEGER NOT NULL DEFAULT 0,
  off_hire_days INTEGER NOT NULL DEFAULT 0,
  billable_days INTEGER NOT NULL DEFAULT 0,
  utilisation REAL,
  base_amount REAL NOT NULL DEFAULT 0,
  vat_rate REAL,
  vat_amount REAL NOT NULL DEFAULT 0,
  total_amount REAL NOT NULL DEFAULT 0,
  idle_expense REAL NOT NULL DEFAULT 0,
  generated_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_eq_ts_unique ON equipment_timesheets(equipment_id, month);
CREATE INDEX IF NOT EXISTS idx_eq_ts_month ON equipment_timesheets(month);

CREATE TABLE IF NOT EXISTS vendor_deductions (
  id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  equipment_id TEXT REFERENCES equipment(id),
  deduction_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  applied_amount REAL NOT NULL DEFAULT 0 CHECK (applied_amount >= 0),
  reason TEXT,
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED','PENDING','PARTIALLY_APPLIED','APPLIED','CANCELLED')),
  cancel_reason TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vded_vendor ON vendor_deductions(vendor_id);
CREATE INDEX IF NOT EXISTS idx_vded_eq ON vendor_deductions(equipment_id);
CREATE INDEX IF NOT EXISTS idx_vded_date ON vendor_deductions(deduction_date);

CREATE TABLE IF NOT EXISTS vendor_deduction_applications (
  id TEXT PRIMARY KEY,
  deduction_id TEXT NOT NULL REFERENCES vendor_deductions(id),
  month TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  applied_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vded_app_ded ON vendor_deduction_applications(deduction_id);
CREATE INDEX IF NOT EXISTS idx_vded_app_month ON vendor_deduction_applications(month);

CREATE TABLE IF NOT EXISTS vendor_advances (
  id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  advance_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  reason TEXT,
  reference TEXT,
  applied_in_month TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vadv_vendor ON vendor_advances(vendor_id);
CREATE INDEX IF NOT EXISTS idx_vadv_date ON vendor_advances(advance_date);

CREATE TABLE IF NOT EXISTS vendor_payments (
  id TEXT PRIMARY KEY,
  vendor_id TEXT NOT NULL REFERENCES vendors(id),
  month TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  payment_method_id TEXT NOT NULL REFERENCES master_list_values(id),
  reference TEXT,
  notes TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_vpay_vendor ON vendor_payments(vendor_id);
CREATE INDEX IF NOT EXISTS idx_vpay_month ON vendor_payments(month);

-- Chunk 5 — Inventory (spec §12). Mirrors prisma/schema.prisma.
CREATE TABLE IF NOT EXISTS inventory_items (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES master_list_values(id),
  unit_id TEXT NOT NULL REFERENCES master_list_values(id),
  description TEXT,
  min_stock REAL NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  reissue_interval_days INTEGER CHECK (reissue_interval_days IS NULL OR reissue_interval_days > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invitem_company ON inventory_items(company_id);
CREATE INDEX IF NOT EXISTS idx_invitem_category ON inventory_items(category_id);

CREATE TABLE IF NOT EXISTS item_variants (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  label TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (item_id, label)
);
CREATE INDEX IF NOT EXISTS idx_variant_item ON item_variants(item_id);

CREATE TABLE IF NOT EXISTS inventory_stores (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  name TEXT NOT NULL,
  location TEXT,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invstore_company ON inventory_stores(company_id);
CREATE INDEX IF NOT EXISTS idx_invstore_project ON inventory_stores(project_id);

CREATE TABLE IF NOT EXISTS inventory_receipts (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES inventory_stores(id),
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  variant_id TEXT REFERENCES item_variants(id),
  receipt_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  unit_cost REAL NOT NULL CHECK (unit_cost >= 0),
  total_cost REAL NOT NULL CHECK (total_cost >= 0),
  expense_id TEXT REFERENCES expenses(id),
  reference TEXT,
  remarks TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invrec_store ON inventory_receipts(store_id);
CREATE INDEX IF NOT EXISTS idx_invrec_item ON inventory_receipts(item_id);
CREATE INDEX IF NOT EXISTS idx_invrec_variant ON inventory_receipts(variant_id);
CREATE INDEX IF NOT EXISTS idx_invrec_date ON inventory_receipts(receipt_date);

CREATE TABLE IF NOT EXISTS inventory_issues (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  store_id TEXT NOT NULL REFERENCES inventory_stores(id),
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  variant_id TEXT REFERENCES item_variants(id),
  issue_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  remarks TEXT,
  early_issue INTEGER NOT NULL DEFAULT 0 CHECK (early_issue IN (0,1)),
  approved_by_id TEXT REFERENCES users(id),
  approved_at TEXT,
  approval_note TEXT,
  deduction_id TEXT REFERENCES employee_deductions(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_inviss_employee ON inventory_issues(employee_id);
CREATE INDEX IF NOT EXISTS idx_inviss_store ON inventory_issues(store_id);
CREATE INDEX IF NOT EXISTS idx_inviss_item ON inventory_issues(item_id);
CREATE INDEX IF NOT EXISTS idx_inviss_date ON inventory_issues(issue_date);

CREATE TABLE IF NOT EXISTS inventory_returns (
  id TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  store_id TEXT NOT NULL REFERENCES inventory_stores(id),
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  variant_id TEXT REFERENCES item_variants(id),
  return_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity > 0),
  condition TEXT NOT NULL CHECK (condition IN ('GOOD','DAMAGED')),
  remarks TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invret_employee ON inventory_returns(employee_id);
CREATE INDEX IF NOT EXISTS idx_invret_store ON inventory_returns(store_id);
CREATE INDEX IF NOT EXISTS idx_invret_item ON inventory_returns(item_id);
CREATE INDEX IF NOT EXISTS idx_invret_date ON inventory_returns(return_date);

CREATE TABLE IF NOT EXISTS inventory_adjustments (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL REFERENCES inventory_stores(id),
  item_id TEXT NOT NULL REFERENCES inventory_items(id),
  variant_id TEXT REFERENCES item_variants(id),
  adjustment_date TEXT NOT NULL,
  quantity REAL NOT NULL CHECK (quantity != 0),
  reason TEXT NOT NULL,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_invadj_store ON inventory_adjustments(store_id);
CREATE INDEX IF NOT EXISTS idx_invadj_item ON inventory_adjustments(item_id);
CREATE INDEX IF NOT EXISTS idx_invadj_date ON inventory_adjustments(adjustment_date);

-- Chunk 6 DDL — Structures, work components, progress, claims (spec §13).
CREATE TABLE IF NOT EXISTS structures (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  type_id TEXT NOT NULL REFERENCES master_list_values(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  location TEXT,
  total_weight REAL NOT NULL CHECK (total_weight > 0),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0,1)),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_struct_company_ref ON structures(company_id, reference);
CREATE INDEX IF NOT EXISTS idx_struct_company ON structures(company_id);
CREATE INDEX IF NOT EXISTS idx_struct_project ON structures(project_id);
CREATE INDEX IF NOT EXISTS idx_struct_type ON structures(type_id);

CREATE TABLE IF NOT EXISTS structure_components (
  id TEXT PRIMARY KEY,
  structure_id TEXT NOT NULL REFERENCES structures(id),
  component_id TEXT NOT NULL REFERENCES master_list_values(id),
  planned_weight REAL NOT NULL CHECK (planned_weight > 0),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_structcomp_struct_comp ON structure_components(structure_id, component_id);
CREATE INDEX IF NOT EXISTS idx_structcomp_structure ON structure_components(structure_id);
CREATE INDEX IF NOT EXISTS idx_structcomp_component ON structure_components(component_id);

CREATE TABLE IF NOT EXISTS structure_progress_entries (
  id TEXT PRIMARY KEY,
  structure_id TEXT NOT NULL REFERENCES structures(id),
  component_id TEXT REFERENCES master_list_values(id),
  progress_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('NOT_STARTED','PARTIALLY_COMPLETE','COMPLETE')),
  note TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_structprog_structure ON structure_progress_entries(structure_id);
CREATE INDEX IF NOT EXISTS idx_structprog_component ON structure_progress_entries(component_id);
CREATE INDEX IF NOT EXISTS idx_structprog_date ON structure_progress_entries(progress_date);

CREATE TABLE IF NOT EXISTS structure_claims (
  id TEXT PRIMARY KEY,
  structure_id TEXT NOT NULL REFERENCES structures(id),
  component_id TEXT REFERENCES master_list_values(id),
  claim_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  description TEXT,
  reference TEXT,
  attachment_file_id TEXT REFERENCES file_assets(id),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_structclaim_structure ON structure_claims(structure_id);
CREATE INDEX IF NOT EXISTS idx_structclaim_component ON structure_claims(component_id);
CREATE INDEX IF NOT EXISTS idx_structclaim_date ON structure_claims(claim_date);

-- Chunk 7 — Ledger, budgets, P&L (spec §8, §14, §4). The ledger itself
-- is a COMPUTED VIEW (lib/ledger.ts) over the source tables — there is
-- no ledger table, so nothing here can drift from the modules that own
-- the money. These four tables are the only new stored data: budgets,
-- manual money-in/out entries, external rental income, company documents.
CREATE TABLE IF NOT EXISTS budgets (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  category_id TEXT NOT NULL REFERENCES master_list_values(id),
  month TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount >= 0),
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_budget_company ON budgets(company_id);
CREATE INDEX IF NOT EXISTS idx_budget_project ON budgets(project_id);
CREATE INDEX IF NOT EXISTS idx_budget_category ON budgets(category_id);
CREATE INDEX IF NOT EXISTS idx_budget_month ON budgets(month);

CREATE TABLE IF NOT EXISTS manual_ledger_entries (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  project_id TEXT REFERENCES projects(id),
  direction TEXT NOT NULL CHECK (direction IN ('IN','OUT')),
  category TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  entry_date TEXT NOT NULL,
  party TEXT,
  reference TEXT,
  payment_method_id TEXT REFERENCES master_list_values(id),
  notes TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_manual_company ON manual_ledger_entries(company_id);
CREATE INDEX IF NOT EXISTS idx_manual_project ON manual_ledger_entries(project_id);
CREATE INDEX IF NOT EXISTS idx_manual_date ON manual_ledger_entries(entry_date);

CREATE TABLE IF NOT EXISTS external_rental_income (
  id TEXT PRIMARY KEY,
  equipment_id TEXT NOT NULL REFERENCES equipment(id),
  rental_from TEXT NOT NULL,
  rental_to TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  renter TEXT,
  reference TEXT,
  payment_method_id TEXT REFERENCES master_list_values(id),
  notes TEXT,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_extrent_equipment ON external_rental_income(equipment_id);
CREATE INDEX IF NOT EXISTS idx_extrent_from ON external_rental_income(rental_from);

CREATE TABLE IF NOT EXISTS company_documents (
  id TEXT PRIMARY KEY,
  company_id TEXT NOT NULL REFERENCES companies(id),
  document_type_id TEXT NOT NULL REFERENCES master_list_values(id),
  document_number TEXT,
  issue_date TEXT,
  expiry_date TEXT,
  file_id TEXT REFERENCES file_assets(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_compdoc_company ON company_documents(company_id);
CREATE INDEX IF NOT EXISTS idx_compdoc_type ON company_documents(document_type_id);
CREATE INDEX IF NOT EXISTS idx_compdoc_expiry ON company_documents(expiry_date);

-- Chunk 9 — Historical import (spec §20). Import runs + per-row migration
-- log. Mirrors prisma/schema.prisma exactly.
CREATE TABLE IF NOT EXISTS import_runs (
  id TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  entity TEXT NOT NULL,
  sheet TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','VALIDATED','COMPLETED')),
  headers_json TEXT NOT NULL DEFAULT '[]',
  parsed_json TEXT NOT NULL DEFAULT '[]',
  mapping_json TEXT,
  validation_json TEXT,
  reconciliation_json TEXT,
  rows_total INTEGER NOT NULL DEFAULT 0,
  rows_ok INTEGER NOT NULL DEFAULT 0,
  rows_failed INTEGER NOT NULL DEFAULT 0,
  rows_duplicate INTEGER NOT NULL DEFAULT 0,
  created_by_id TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_import_runs_entity ON import_runs(entity);
CREATE INDEX IF NOT EXISTS idx_import_runs_status ON import_runs(status);

CREATE TABLE IF NOT EXISTS import_rows (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES import_runs(id),
  source_row INTEGER NOT NULL,
  entity TEXT NOT NULL,
  record_type TEXT NOT NULL,
  record_id TEXT,
  migration_ref TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('IMPORTED','FAILED','DUPLICATE','SKIPPED')),
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_import_rows_run ON import_rows(run_id);
CREATE INDEX IF NOT EXISTS idx_import_rows_record ON import_rows(record_type, record_id);
`;
