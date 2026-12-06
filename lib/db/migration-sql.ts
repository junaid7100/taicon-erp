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
`;