// Structures helpers (Chunk 6, spec §13).
// One shared module used by every structures / progress / claims API route
// and the structures export, so structure, progress and claim math lives
// in exactly one place — no route re-implements it.
//
// CORE RULE (spec §13, stated verbatim in the live UI): Completed =
// physical work finished; Claimed = payment actually received. A structure
// can be partially complete and still have a payment for a completed
// portion. Payment creates PROJECT REVENUE but does NOT change physical
// progress. This is enforced structurally, not just in copy:
//   - structure_progress_entries has NO money field;
//   - structure_claims has NO progress/status field;
//   - insertClaim() never writes a progress entry;
//   - insertProgressEntry() never writes a claim or touches money.
// Progress and money are read from different tables by different
// functions (structureProgress / structureClaimTotals), so the two can
// never be confused — and Chunk 7 reads revenue from structure_claims
// only (see the Chunk 7 contract in chunks/06-structures.md).
//
// Work components (spec §13): the phase breakdown is a CONFIGURABLE
// placeholder — the spec itself says the detailed phase breakdown and
// weight-based claim calculation must be confirmed by TAICON before
// finalising. So: components are WORK_COMPONENT Master Data values, each
// carrying a configurable `weight` in tonnes (the default planned weight
// for that phase); each structure links the components that apply to it
// with a planned weight each (which may override the Master Data
// default). Claim amounts are recorded per component, so a claim can be
// tied to a completed portion.
//
// Progress (spec §13): Not Started / Partially Complete / Complete —
// "click a status to advance it". Progress entries are dated and audited.
// The current status of a structure or a component is the latest entry
// for it (by date, then by creation time). A structure with no
// structure-level entry derives its status from its components: all
// components Complete → Complete; any component Partially Complete or
// Complete → Partially Complete; otherwise Not Started. A structure-level
// COMPLETE entry is blocked while any linked component is not Complete —
// the tower in the spec example (base complete, upper in progress) must
// NOT be markable fully complete.
//
// Claims (spec §13): Structure, Work component, Date, Amount, Description,
// Reference, Attachment (via the Chunk 0 file API, owner type
// "StructureClaim"). A claim is a dated money transaction — it is never
// edited or deleted (a wrong claim is corrected by a new claim, never by
// editing the original row); only the attachment link may be set after
// creation, exactly like an expense receipt file (Chunk 3).
import { getDb, cuid, nowIso } from "./db";
import { round2, isValidDate, isValidMonth, monthRange, monthLabel } from "./payroll";
import { validMasterValue } from "./finance";

export { round2, isValidDate, isValidMonth, monthRange, monthLabel };
export { validMasterValue } from "./finance";

// ---------------------------------------------------------------------------
// Progress statuses
// ---------------------------------------------------------------------------

export const PROGRESS_STATUSES = ["NOT_STARTED", "PARTIALLY_COMPLETE", "COMPLETE"] as const;
export type ProgressStatus = (typeof PROGRESS_STATUSES)[number];

export const PROGRESS_STATUS_LABELS: Record<ProgressStatus, string> = {
  NOT_STARTED: "Not Started",
  PARTIALLY_COMPLETE: "Partially Complete",
  COMPLETE: "Complete",
};

/** The next status when "clicking to advance it" (spec §13). Complete is
 *  the end of the line — there is nowhere to advance to. */
export function nextProgressStatus(status: ProgressStatus): ProgressStatus | null {
  if (status === "NOT_STARTED") return "PARTIALLY_COMPLETE";
  if (status === "PARTIALLY_COMPLETE") return "COMPLETE";
  return null;
}

export function isProgressStatus(s: string): s is ProgressStatus {
  return (PROGRESS_STATUSES as readonly string[]).includes(s);
}

// ---------------------------------------------------------------------------
// Structures
// ---------------------------------------------------------------------------

export interface StructureComponentRow {
  id: string;
  structure_id: string;
  component_id: string;
  component_label: string | null;
  component_weight: number | null; // Master Data default weight (tonnes)
  planned_weight: number; // tonnes for this structure
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface StructureRow {
  id: string;
  reference: string;
  type_id: string;
  type_label: string | null;
  company_id: string;
  company_name: string | null;
  project_id: string | null;
  project_name: string | null;
  location: string | null;
  total_weight: number; // tonnes
  is_active: number;
  created_by_id: string | null;
  created_at: string;
  updated_at: string;
  components?: StructureComponentRow[];
  // Derived, computed by structureWithProgress() — never stored.
  status?: ProgressStatus;
  status_label?: string;
  claimed_total?: number; // SAR claimed against this structure (all components)
}

export const STRUCTURE_SELECT = `
  s.*, t.label AS type_label, c.name AS company_name, p.name AS project_name
  FROM structures s
  LEFT JOIN master_list_values t ON t.id = s.type_id
  LEFT JOIN companies c ON c.id = s.company_id
  LEFT JOIN projects p ON p.id = s.project_id
`;

export async function getStructure(id: string): Promise<StructureRow | undefined> {
  return await getDb().prepare(`SELECT ${STRUCTURE_SELECT} WHERE s.id = ?`).get(id) as unknown as StructureRow | undefined;
}

export async function listStructures(filters: { companyId?: string; projectId?: string; typeId?: string; includeInactive?: boolean } = {}): Promise<StructureRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.projectId) { where.push("s.project_id = ?"); params.push(filters.projectId); }
  if (filters.typeId) { where.push("s.type_id = ?"); params.push(filters.typeId); }
  if (!filters.includeInactive) where.push("s.is_active = 1");
  const sql = `SELECT ${STRUCTURE_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY s.reference`;
  return await db.prepare(sql).all(...params) as unknown as StructureRow[];
}

/** Active WORK_COMPONENT Master Data values, with their configurable
 *  default weight (tonnes) — the phase list Chief Admin configures. */
export async function listWorkComponents(): Promise<{ id: string; label: string; weight: number | null }[]> {
  return await getDb()
    .prepare("SELECT id, label, weight FROM master_list_values WHERE type = 'WORK_COMPONENT' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string; weight: number | null }[];
}

export async function listStructureTypes(): Promise<{ id: string; label: string }[]> {
  return await getDb()
    .prepare("SELECT id, label FROM master_list_values WHERE type = 'STRUCTURE_TYPE' AND is_active = 1 ORDER BY sort_order, label")
    .all() as { id: string; label: string }[];
}

/** The components linked to one structure, with their planned weights
 *  and the Master Data default weight for each. */
export async function listStructureComponents(structureId: string): Promise<StructureComponentRow[]> {
  return await getDb()
    .prepare(
      `SELECT sc.*, mv.label AS component_label, mv.weight AS component_weight
       FROM structure_components sc
       LEFT JOIN master_list_values mv ON mv.id = sc.component_id
       WHERE sc.structure_id = ? ORDER BY mv.sort_order, mv.label`
    )
    .all(structureId) as unknown as StructureComponentRow[];
}

export interface StructureComponentInput {
  componentId: string;
  plannedWeight?: number | null; // null/undefined = use the Master Data weight
}

/** Validate a component list: every component must be an active
 *  WORK_COMPONENT value, no duplicates, and every component must end up
 *  with a planned weight > 0 — either given here or from the Master Data
 *  `weight` (tonnes). Returns an error message, or the resolved list
 *  (componentId + plannedWeight) when valid. */
export async function resolveComponents(
  inputs: StructureComponentInput[]
): Promise<{ error: string | null; resolved: { componentId: string; plannedWeight: number }[] }> {
  const db = getDb();
  const resolved: { componentId: string; plannedWeight: number }[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    if (!input.componentId) return { error: "Every work component needs a componentId", resolved: [] };
    if (seen.has(input.componentId)) return { error: "A work component may only be linked once per structure", resolved: [] };
    seen.add(input.componentId);
    const row = await db
      .prepare("SELECT id, label, weight FROM master_list_values WHERE id = ? AND type = 'WORK_COMPONENT'")
      .get(input.componentId) as { id: string; label: string; weight: number | null } | undefined;
    if (!row) return { error: "Work component must be a work component value", resolved: [] };
    const active = await db.prepare("SELECT is_active FROM master_list_values WHERE id = ?").get(input.componentId) as { is_active: number } | undefined;
    if (!active || !active.is_active) return { error: `Work component "${row.label}" is deactivated`, resolved: [] };
    const planned =
      input.plannedWeight !== undefined && input.plannedWeight !== null
        ? Number(input.plannedWeight)
        : row.weight;
    if (planned === null || planned === undefined || !Number.isFinite(planned) || planned <= 0) {
      return {
        error: `Work component "${row.label}" needs a planned weight in tonnes — give one here or set the component's weight in Master Data`,
        resolved: [],
      };
    }
    resolved.push({ componentId: input.componentId, plannedWeight: round2(planned) });
  }
  return { error: null, resolved };
}

export interface StructureInput {
  reference: string;
  typeId: string;
  companyId: string;
  projectId?: string | null;
  location?: string | null;
  totalWeight: number;
  components: StructureComponentInput[];
}

/** Validate a structure (create or merged edit). Returns an error
 *  message, or null when valid. Component weights are resolved by the
 *  caller with resolveComponents() — this checks the structure fields
 *  and that the reference is unique within the company. */
export async function validateStructureInput(input: StructureInput, excludeId?: string): Promise<string | null> {
  const db = getDb();
  if (!input.reference || !String(input.reference).trim()) return "Reference is required";
  const company = await db.prepare("SELECT id FROM companies WHERE id = ?").get(input.companyId) as { id: string } | undefined;
  if (!company) return "Company not found";
  if (!await validMasterValue(input.typeId, "STRUCTURE_TYPE")) return "Type must be an active structure type";
  if (input.projectId) {
    const project = await db.prepare("SELECT id, company_id FROM projects WHERE id = ?").get(input.projectId) as { id: string; company_id: string } | undefined;
    if (!project) return "Project not found";
    if (project.company_id !== input.companyId) return "The project belongs to a different company";
  }
  if (!Number.isFinite(input.totalWeight) || input.totalWeight <= 0) return "Total weight must be more than 0 tonnes";
  if (!Array.isArray(input.components)) return "components must be a list of work components";
  const clash = await db.prepare("SELECT id FROM structures WHERE company_id = ? AND reference = ?").get(input.companyId, String(input.reference).trim()) as { id: string } | undefined;
  if (clash && clash.id !== excludeId) return `A structure with reference "${String(input.reference).trim()}" already exists for this company`;
  return null;
}

/** Insert a validated structure with its component links. The caller
 *  validates first (validateStructureInput + resolveComponents) and
 *  writes the audit entry. */
export async function insertStructure(input: StructureInput, resolvedComponents: { componentId: string; plannedWeight: number }[], createdById: string | null): Promise<StructureRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO structures (id, reference, type_id, company_id, project_id, location, total_weight, is_active, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  ).run(
    id, String(input.reference).trim(), input.typeId, input.companyId, input.projectId || null,
    input.location?.trim() || null, round2(input.totalWeight), createdById, now, now
  );
  for (const c of resolvedComponents) {
    await db.prepare(
      `INSERT INTO structure_components (id, structure_id, component_id, planned_weight, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(cuid(), id, c.componentId, c.plannedWeight, createdById, now, now);
  }
  return (await getStructure(id))!;
}

/** Replace a structure's component links with a validated, resolved
 *  list (full replace — links are configuration, not transactions, so
 *  replacing them never deletes progress entries or claims, which
 *  reference the structure and component directly). */
export async function replaceStructureComponents(structureId: string, resolvedComponents: { componentId: string; plannedWeight: number }[], actorId: string | null): Promise<void> {
  const db = getDb();
  const now = nowIso();
  await db.prepare("DELETE FROM structure_components WHERE structure_id = ?").run(structureId);
  for (const c of resolvedComponents) {
    await db.prepare(
      `INSERT INTO structure_components (id, structure_id, component_id, planned_weight, created_by_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(cuid(), structureId, c.componentId, c.plannedWeight, actorId, now, now);
  }
}

// ---------------------------------------------------------------------------
// Progress — dated entries; money never enters here (spec §13 core rule)
// ---------------------------------------------------------------------------

export interface ProgressEntryRow {
  id: string;
  structure_id: string;
  structure_reference: string | null;
  component_id: string | null;
  component_label: string | null;
  progress_date: string;
  status: ProgressStatus;
  status_label: string;
  note: string | null;
  created_by_id: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export const PROGRESS_SELECT = `
  pe.*, s.reference AS structure_reference, mv.label AS component_label,
  u.full_name AS created_by_name
  FROM structure_progress_entries pe
  LEFT JOIN structures s ON s.id = pe.structure_id
  LEFT JOIN master_list_values mv ON mv.id = pe.component_id
  LEFT JOIN users u ON u.id = pe.created_by_id
`;

export async function getProgressEntry(id: string): Promise<ProgressEntryRow | undefined> {
  const row = await getDb().prepare(`SELECT ${PROGRESS_SELECT} WHERE pe.id = ?`).get(id) as unknown as ProgressEntryRow | undefined;
  if (row) row.status_label = PROGRESS_STATUS_LABELS[row.status];
  return row;
}

export async function listProgressEntries(filters: { companyId?: string; structureId?: string; componentId?: string; month?: string } = {}): Promise<ProgressEntryRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.structureId) { where.push("pe.structure_id = ?"); params.push(filters.structureId); }
  if (filters.componentId) { where.push("pe.component_id IS ?"); params.push(filters.componentId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("pe.progress_date >= ? AND pe.progress_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${PROGRESS_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY pe.progress_date DESC, pe.created_at DESC`;
  const rows = await db.prepare(sql).all(...params) as unknown as ProgressEntryRow[];
  for (const r of rows) r.status_label = PROGRESS_STATUS_LABELS[r.status];
  return rows;
}

/** The current status of one structure or one of its components: the
 *  latest entry for it (by date, then by creation time). No entry yet
 *  means Not Started. */
export async function currentStatus(structureId: string, componentId: string | null): Promise<ProgressStatus> {
  const row = await getDb()
    .prepare(
      `SELECT status FROM structure_progress_entries
       WHERE structure_id = ? AND component_id IS ?
       ORDER BY progress_date DESC, created_at DESC LIMIT 1`
    )
    .get(structureId, componentId) as { status: ProgressStatus } | undefined;
  return row?.status ?? "NOT_STARTED";
}

/** A structure's overall status + per-component statuses, derived live
 *  (never stored, so the register, the progress page and the monthly view
 *  can never disagree). A structure-level entry, when one exists, is the
 *  structure's status; otherwise it is derived from its components: all
 *  Complete → Complete; any Partially Complete or Complete → Partially
 *  Complete; otherwise Not Started. */
export async function structureProgress(structureId: string): Promise<{
  status: ProgressStatus;
  statusLabel: string;
  structureLevel: ProgressStatus | null;
  components: { componentId: string; componentLabel: string | null; plannedWeight: number; status: ProgressStatus; statusLabel: string; claimedTotal: number }[];
}> {
  const structureLevelRow = await getDb()
    .prepare(
      `SELECT status FROM structure_progress_entries
       WHERE structure_id = ? AND component_id IS NULL
       ORDER BY progress_date DESC, created_at DESC LIMIT 1`
    )
    .get(structureId) as { status: ProgressStatus } | undefined;
  const structureLevel = structureLevelRow?.status ?? null;
  const links = await listStructureComponents(structureId);
  const components = await Promise.all(links.map(async (link) => {
    const status = await currentStatus(structureId, link.component_id);
    return {
      componentId: link.component_id,
      componentLabel: link.component_label,
      plannedWeight: link.planned_weight,
      status,
      statusLabel: PROGRESS_STATUS_LABELS[status],
      claimedTotal: await claimTotalFor(structureId, link.component_id),
    };
  }));
  let status: ProgressStatus;
  if (structureLevel) {
    status = structureLevel;
  } else if (components.length === 0) {
    status = "NOT_STARTED";
  } else if (components.every((c) => c.status === "COMPLETE")) {
    status = "COMPLETE";
  } else if (components.some((c) => c.status === "PARTIALLY_COMPLETE" || c.status === "COMPLETE")) {
    status = "PARTIALLY_COMPLETE";
  } else {
    status = "NOT_STARTED";
  }
  return { status, statusLabel: PROGRESS_STATUS_LABELS[status], structureLevel, components };
}

/** A structure with its components, derived progress and claimed total —
 *  the one shape the list, detail, monthly view and export all use. */
export async function structureWithProgress(structure: StructureRow): Promise<StructureRow> {
  const progress = await structureProgress(structure.id);
  return {
    ...structure,
    components: await Promise.all(progress.components.map(async (c) => {
      const link = (await listStructureComponents(structure.id)).find((l) => l.component_id === c.componentId)!;
      return { ...link };
    })),
    status: progress.status,
    status_label: progress.statusLabel,
    claimed_total: await claimTotalFor(structure.id, null),
  };
}

export interface ProgressInput {
  structureId: string;
  componentId?: string | null;
  progressDate: string;
  status: ProgressStatus;
  note?: string | null;
}

/** Validate a progress entry. Returns an error message, or null when
 *  valid. The structure-level COMPLETE guard lives here too: a structure
 *  may not be marked fully complete while any linked component is not
 *  Complete — the spec §13 example (Tower 124: base complete, upper in
 *  progress) must stay partially complete. */
export async function validateProgressInput(input: ProgressInput): Promise<string | null> {
  const structure = await getStructure(input.structureId);
  if (!structure) return "Structure not found";
  if (!structure.is_active) return "Structure is deactivated";
  if (!isValidDate(input.progressDate)) return "progressDate must be YYYY-MM-DD";
  if (!isProgressStatus(input.status)) return "status must be NOT_STARTED, PARTIALLY_COMPLETE or COMPLETE";
  if (input.componentId) {
    const link = (await listStructureComponents(input.structureId)).find((l) => l.component_id === input.componentId);
    if (!link) return "The work component is not linked to this structure";
  }
  if (!input.componentId && input.status === "COMPLETE") {
    const progress = await structureProgress(input.structureId);
    const incomplete = progress.components.filter((c) => c.status !== "COMPLETE");
    if (incomplete.length > 0) {
      const names = incomplete.map((c) => c.componentLabel ?? c.componentId).join(", ");
      return `Cannot mark the structure Complete while ${names} ${incomplete.length === 1 ? "is" : "are"} not Complete — record the component progress first`;
    }
  }
  return null;
}

/** Insert a validated, dated progress entry. This writes to
 *  structure_progress_entries ONLY — it never touches money, claims or
 *  revenue. The caller validates first and writes the audit entry. */
export async function insertProgressEntry(input: ProgressInput, createdById: string | null): Promise<ProgressEntryRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO structure_progress_entries (id, structure_id, component_id, progress_date, status, note, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.structureId, input.componentId || null, input.progressDate, input.status,
    input.note?.trim() || null, createdById, now, now
  );
  return (await getProgressEntry(id))!;
}

// ---------------------------------------------------------------------------
// Claims — payment actually received (spec §13 core rule)
// ---------------------------------------------------------------------------

export interface ClaimRow {
  id: string;
  structure_id: string;
  structure_reference: string | null;
  component_id: string | null;
  component_label: string | null;
  claim_date: string;
  amount: number; // SAR — project revenue
  description: string | null;
  reference: string | null;
  attachment_file_id: string | null;
  created_by_id: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
}

export const CLAIM_SELECT = `
  cl.*, s.reference AS structure_reference, mv.label AS component_label,
  u.full_name AS created_by_name
  FROM structure_claims cl
  LEFT JOIN structures s ON s.id = cl.structure_id
  LEFT JOIN master_list_values mv ON mv.id = cl.component_id
  LEFT JOIN users u ON u.id = cl.created_by_id
`;

export async function getClaim(id: string): Promise<ClaimRow | undefined> {
  return await getDb().prepare(`SELECT ${CLAIM_SELECT} WHERE cl.id = ?`).get(id) as unknown as ClaimRow | undefined;
}

export async function listClaims(filters: { companyId?: string; structureId?: string; componentId?: string; month?: string } = {}): Promise<ClaimRow[]> {
  const db = getDb();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (filters.companyId) { where.push("s.company_id = ?"); params.push(filters.companyId); }
  if (filters.structureId) { where.push("cl.structure_id = ?"); params.push(filters.structureId); }
  if (filters.componentId) { where.push("cl.component_id IS ?"); params.push(filters.componentId); }
  if (filters.month) {
    const { start, end } = monthRange(filters.month);
    where.push("cl.claim_date >= ? AND cl.claim_date <= ?");
    params.push(start, end);
  }
  const sql = `SELECT ${CLAIM_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY cl.claim_date DESC, cl.created_at DESC`;
  return await db.prepare(sql).all(...params) as unknown as ClaimRow[];
}

/** Total claimed (SAR) for a structure, or for one of its components
 *  (componentId null = the whole structure). This is PROJECT REVENUE —
 *  Chunk 7 reads it from structure_claims; it is never derived from
 *  progress, and progress is never derived from it. */
export async function claimTotalFor(structureId: string, componentId: string | null): Promise<number> {
  const db = getDb();
  const row =
    componentId === null
      ? (await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM structure_claims WHERE structure_id = ?").get(structureId) as { total: number })
      : (await db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM structure_claims WHERE structure_id = ? AND component_id IS ?").get(structureId, componentId) as { total: number });
  return round2(row.total);
}

export interface ClaimInput {
  structureId: string;
  componentId?: string | null;
  claimDate: string;
  amount: number;
  description?: string | null;
  reference?: string | null;
  attachmentFileId?: string | null;
}

/** Validate a claim. A claim does NOT require the component to be
 *  Complete — a payment for a completed portion is recorded against the
 *  component that was completed, and the structure may still be partially
 *  complete (spec §13 example). The component, when given, must be linked
 *  to the structure. */
export async function validateClaimInput(input: ClaimInput): Promise<string | null> {
  const db = getDb();
  const structure = await getStructure(input.structureId);
  if (!structure) return "Structure not found";
  if (!structure.is_active) return "Structure is deactivated";
  if (input.componentId) {
    const link = (await listStructureComponents(input.structureId)).find((l) => l.component_id === input.componentId);
    if (!link) return "The work component is not linked to this structure";
  }
  if (!isValidDate(input.claimDate)) return "claimDate must be YYYY-MM-DD";
  if (!Number.isFinite(input.amount) || input.amount <= 0) return "amount must be more than 0 SAR";
  if (input.attachmentFileId) {
    const file = await db.prepare("SELECT id FROM file_assets WHERE id = ?").get(input.attachmentFileId) as { id: string } | undefined;
    if (!file) return "Attachment file not found — upload it first through the file API";
  }
  return null;
}

/** Insert a validated claim. This writes to structure_claims ONLY — it
 *  never writes a progress entry and never changes any status. The
 *  structure stays exactly as progressed as it was before the payment.
 *  The caller validates first and writes the audit entry. */
export async function insertClaim(input: ClaimInput, createdById: string | null): Promise<ClaimRow> {
  const db = getDb();
  const now = nowIso();
  const id = cuid();
  await db.prepare(
    `INSERT INTO structure_claims (id, structure_id, component_id, claim_date, amount, description, reference, attachment_file_id, created_by_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id, input.structureId, input.componentId || null, input.claimDate, round2(input.amount),
    input.description?.trim() || null, input.reference?.trim() || null,
    input.attachmentFileId || null, createdById, now, now
  );
  return (await getClaim(id))!;
}

// ---------------------------------------------------------------------------
// Monthly views
// ---------------------------------------------------------------------------

export async function monthlyProgress(month: string, filters: { companyId?: string } = {}): Promise<{
  month: string;
  label: string;
  entries: number;
  notStarted: number;
  partiallyComplete: number;
  complete: number;
  structuresTouched: number;
  byDay: { date: string; entries: number; complete: number }[];
  perStructure: { structureId: string; reference: string | null; status: string; statusLabel: string; entries: number }[];
}> {
  const entries = await listProgressEntries({ ...filters, month });
  const byDayMap = new Map<string, { entries: number; complete: number }>();
  for (const e of entries) {
    const d = byDayMap.get(e.progress_date) ?? { entries: 0, complete: 0 };
    d.entries += 1;
    if (e.status === "COMPLETE") d.complete += 1;
    byDayMap.set(e.progress_date, d);
  }
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, ...v }));
  const structureIds = [...new Set(entries.map((e) => e.structure_id))];
  const perStructure = await Promise.all(structureIds.map(async (id) => {
    const s = await getStructure(id);
    const p = await structureProgress(id);
    return {
      structureId: id,
      reference: s?.reference ?? null,
      status: p.status,
      statusLabel: p.statusLabel,
      entries: entries.filter((e) => e.structure_id === id).length,
    };
  }));
  return {
    month,
    label: monthLabel(month),
    entries: entries.length,
    notStarted: entries.filter((e) => e.status === "NOT_STARTED").length,
    partiallyComplete: entries.filter((e) => e.status === "PARTIALLY_COMPLETE").length,
    complete: entries.filter((e) => e.status === "COMPLETE").length,
    structuresTouched: structureIds.length,
    byDay,
    perStructure,
  };
}

export async function monthlyClaims(month: string, filters: { companyId?: string; structureId?: string } = {}): Promise<{
  month: string;
  label: string;
  claims: number;
  totalAmount: number;
  structuresPaid: number;
  byDay: { date: string; claims: number; amount: number }[];
}> {
  const claims = await listClaims({ ...filters, month });
  const byDayMap = new Map<string, { claims: number; amount: number }>();
  for (const c of claims) {
    const d = byDayMap.get(c.claim_date) ?? { claims: 0, amount: 0 };
    d.claims += 1;
    d.amount = round2(d.amount + c.amount);
    byDayMap.set(c.claim_date, d);
  }
  const byDay = [...byDayMap.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, v]) => ({ date, ...v }));
  return {
    month,
    label: monthLabel(month),
    claims: claims.length,
    totalAmount: round2(claims.reduce((sum, c) => sum + c.amount, 0)),
    structuresPaid: new Set(claims.map((c) => c.structure_id)).size,
    byDay,
  };
}

// ---------------------------------------------------------------------------
// Exports (spec §15) — structures + claims.
// ---------------------------------------------------------------------------

export const STRUCTURE_CSV_COLUMNS = [
  "Reference",
  "Type",
  "Company",
  "Project",
  "Location",
  "Total Weight (t)",
  "Status",
  "Claimed (SAR)",
] as const;

export function structureCsvRow(s: StructureRow): Record<string, unknown> {
  return {
    Reference: s.reference,
    Type: s.type_label ?? "",
    Company: s.company_name ?? "",
    Project: s.project_name ?? "Company level",
    Location: s.location ?? "",
    "Total Weight (t)": s.total_weight,
    Status: s.status_label ?? PROGRESS_STATUS_LABELS[s.status ?? "NOT_STARTED"],
    "Claimed (SAR)": s.claimed_total ?? 0,
  };
}

export const CLAIM_CSV_COLUMNS = [
  "Claim Date",
  "Structure",
  "Work Component",
  "Amount (SAR)",
  "Description",
  "Reference",
] as const;

export function claimCsvRow(c: ClaimRow): Record<string, unknown> {
  return {
    "Claim Date": c.claim_date,
    Structure: c.structure_reference ?? "",
    "Work Component": c.component_label ?? "Whole structure",
    "Amount (SAR)": c.amount,
    Description: c.description ?? "",
    Reference: c.reference ?? "",
  };
}

// ---------------------------------------------------------------------------
// Progress export (spec §15) — one row per progress entry. The Claimed
// column is the money claimed against that component (or the whole
// structure), so the unclaimed portion of the progress is visible in
// the same export. Format designed in Chunk 8 (no existing format was
// supplied).
// ---------------------------------------------------------------------------

export const PROGRESS_CSV_COLUMNS = [
  "Progress Date",
  "Structure",
  "Work Component",
  "Status",
  "Planned Weight (t)",
  "Claimed (SAR)",
  "Note",
  "Entered By",
] as const;

export async function progressCsvRow(e: ProgressEntryRow): Promise<Record<string, unknown>> {
  const claimed = e.component_id ? await claimTotalFor(e.structure_id, e.component_id) : await claimTotalFor(e.structure_id, null);
  let plannedWeight: number | "" = "";
  if (e.component_id) {
    plannedWeight = (await listStructureComponents(e.structure_id)).find((l) => l.component_id === e.component_id)?.planned_weight ?? "";
  } else {
    plannedWeight = (await getStructure(e.structure_id))?.total_weight ?? "";
  }
  return {
    "Progress Date": e.progress_date,
    Structure: e.structure_reference ?? "",
    "Work Component": e.component_label ?? "Whole structure",
    Status: e.status_label,
    "Planned Weight (t)": plannedWeight,
    "Claimed (SAR)": claimed,
    Note: e.note ?? "",
    "Entered By": e.created_by_name ?? "",
  };
}
