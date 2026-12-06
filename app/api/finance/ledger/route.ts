import { getDb } from "@/lib/db";
import { requireRoles, json, error } from "@/lib/api";
import { listMoneyEvents, ledgerSummary, isValidDate, type LedgerFilters } from "@/lib/ledger";

// Money in / out ledger — spec §8. A management statement, NOT a full
// double-entry general ledger: every money event is a dated money-in or
// money-out transaction, computed from its owning module's table (see
// lib/ledger.ts). Filters: any start/end date, company, project,
// direction, category, party, equipment, structure, payment method,
// entered-by (spec filters, plus the Equipment / Structure dimensions
// the live ledger missed).
const ROLES = ["FINANCE", "CHIEF_ADMIN"] as const;

export async function GET(req: Request) {
  const auth = await requireRoles([...ROLES]);
  if ("response" in auth) return auth.response;
  const q = new URL(req.url).searchParams;
  const from = q.get("from") || undefined;
  const to = q.get("to") || undefined;
  if (from && !isValidDate(from)) return error("from must be YYYY-MM-DD", 400);
  if (to && !isValidDate(to)) return error("to must be YYYY-MM-DD", 400);
  if (from && to && from > to) return error("from must not be after to", 400);
  const direction = q.get("direction");
  if (direction && direction !== "IN" && direction !== "OUT") return error("direction must be IN or OUT", 400);
  const filters: LedgerFilters = {};
  if (from) filters.from = from;
  if (to) filters.to = to;
  if (q.get("companyId")) filters.companyId = q.get("companyId")!;
  if (q.get("projectId")) filters.projectId = q.get("projectId")!;
  if (direction) filters.direction = direction as "IN" | "OUT";
  if (q.get("categoryId")) filters.categoryId = q.get("categoryId")!;
  if (q.get("category")) filters.category = q.get("category")!;
  if (q.get("party")) filters.party = q.get("party")!;
  if (q.get("equipmentId")) filters.equipmentId = q.get("equipmentId")!;
  if (q.get("structureId")) filters.structureId = q.get("structureId")!;
  if (q.get("paymentMethodId")) filters.paymentMethodId = q.get("paymentMethodId")!;
  if (q.get("enteredById")) filters.enteredById = q.get("enteredById")!;
  const events = await listMoneyEvents(filters);
  const summary = ledgerSummary(events);
  const db = getDb();
  // Filter options, from the company-scoped event set (before the other
  // filters narrow it), so a filter never hides its own other values.
  const scoped = await listMoneyEvents({ companyId: filters.companyId, from, to });
  const uniq = <T,>(rows: T[], key: (r: T) => string | null, label: (r: T) => string | null) => {
    const map = new Map<string, string>();
    for (const r of rows) {
      const k = key(r);
      if (k && !map.has(k)) map.set(k, label(r) ?? k);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  };
  const companies = ((await db.prepare("SELECT id, name FROM companies ORDER BY name").all()) as { id: string; name: string }[]).map((c) => ({ id: c.id, name: c.name }));
  const projects = ((await db.prepare("SELECT id, name FROM projects ORDER BY name").all()) as { id: string; name: string }[]).map((p) => ({ id: p.id, name: p.name }));
  return json({
    events,
    summary,
    options: {
      companies,
      projects,
      categories: uniq(scoped, (e) => e.category, (e) => e.category),
      parties: uniq(scoped, (e) => e.party, (e) => e.party),
      equipment: uniq(scoped, (e) => e.equipmentId, (e) => e.equipmentCode),
      structures: uniq(scoped, (e) => e.structureId, (e) => e.structureReference),
      paymentMethods: uniq(scoped, (e) => e.paymentMethodId, (e) => e.paymentMethodLabel),
      enteredBy: uniq(scoped, (e) => e.enteredById, (e) => e.enteredByName),
    },
  });
}
