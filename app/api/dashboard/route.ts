import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";

// Dashboard shell data (Chunk 0): counts are real; money KPIs are SAR 0 until
// Chunks 2–7 create transactions. Mirrors the live dashboard cards.
export async function GET() {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const db = getDb();
  const companies = (db.prepare("SELECT COUNT(*) AS n FROM companies").get() as { n: number }).n;
  const projects = (db.prepare("SELECT COUNT(*) AS n FROM projects").get() as { n: number }).n;
  const users = (db.prepare("SELECT COUNT(*) AS n FROM users WHERE status='ACTIVE'").get() as { n: number }).n;
  const pendingApprovals = (db.prepare("SELECT COUNT(*) AS n FROM approval_requests WHERE status='PENDING'").get() as { n: number }).n;
  const auditEvents = (db.prepare("SELECT COUNT(*) AS n FROM audit_events").get() as { n: number }).n;
  // Workforce is real since Chunk 1 built the employee register (was a
  // hardcoded "0 people" placeholder in Chunk 0).
  const workforce = (db.prepare("SELECT COUNT(*) AS n FROM employees WHERE status='WORKING'").get() as { n: number }).n;
  const onVacation = (db.prepare("SELECT COUNT(*) AS n FROM employees WHERE status='VACATION'").get() as { n: number }).n;
  const recent = db.prepare("SELECT * FROM audit_events ORDER BY created_at DESC LIMIT 6").all() as Record<string, unknown>[];
  return json({
    kpis: [
      { label: "Project revenue", value: "SAR 0", sub: `${projects} projects · to date`, href: "/reports/consolidated" },
      { label: "Project costs", value: "SAR 0", sub: "of revenue", href: "/reports/consolidated" },
      { label: "Net operating profit", value: "SAR 0", sub: "margin after G&A", href: "/reports/consolidated" },
      { label: "Active workforce", value: `${workforce} people`, sub: `${onVacation} on vacation`, href: "/hr/employees" },
    ],
    counts: { companies, projects, users, pendingApprovals, auditEvents },
    recentActivity: recent,
  });
}
