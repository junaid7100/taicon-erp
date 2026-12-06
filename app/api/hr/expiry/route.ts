import { getDb } from "@/lib/db";
import { requireAuth, json } from "@/lib/api";
import { DOCUMENT_SELECT, withExpiry, type DocumentRow } from "@/lib/hr";

// Expiry timeline — spec §5.3 (live §6.5 pattern: "Dec 2026 · 0 documents
// due", period summary + daily expiry list). ?month=YYYY-MM, defaults to
// the current month (Asia/Riyadh). "Due" = expiry date inside the month.
// "Lapsed" = already expired before the month starts. "Still valid" =
// active documents whose expiry is after the month ends.
export async function GET(req: Request) {
  const auth = await requireAuth();
  if ("response" in auth) return auth.response;
  const now = new Date();
  const month = new URL(req.url).searchParams.get("month") || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [y, m] = month.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return json({ error: "month must be YYYY-MM" }, 400);
  const start = `${month}-01`;
  const endDay = new Date(y, m, 0).getDate();
  const end = `${month}-${String(endDay).padStart(2, "0")}`;
  const rows = await getDb()
    .prepare(`SELECT ${DOCUMENT_SELECT} WHERE d.is_active = 1 AND d.expiry_date IS NOT NULL ORDER BY d.expiry_date`)
    .all() as unknown as Omit<DocumentRow, "state" | "days_to_expiry">[];
  const documents = rows.map(withExpiry);
  const due = documents.filter((d) => d.expiry_date! >= start && d.expiry_date! <= end);
  const lapsed = documents.filter((d) => d.expiry_date! < start);
  const stillValid = documents.filter((d) => d.expiry_date! > end);
  const employeesAffected = new Set(due.map((d) => d.employee_id)).size;
  const byDay: Record<string, DocumentRow[]> = {};
  for (const d of due) {
    (byDay[d.expiry_date!] = byDay[d.expiry_date!] || []).push(d);
  }
  return json({
    month,
    summary: { due: due.length, employeesAffected, lapsed: lapsed.length, stillValid: stillValid.length },
    due,
    lapsed,
    byDay,
  });
}
