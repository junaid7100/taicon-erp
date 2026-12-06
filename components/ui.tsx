// Shared UI primitives (Chunk 0, restyled Chunk 14 — modern minimalist).
// One system: hairline-bordered cards, restrained teal accent, small-caps
// labels, consistent buttons/inputs/badges/tables across all 48 pages.

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  eyebrow,
  children,
}: {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-teal-700">{eyebrow}</p>
        )}
        <h1 className="text-[1.55rem] font-bold leading-tight tracking-tight text-slate-900">{title}</h1>
        {subtitle && <p className="mt-1 max-w-2xl text-sm text-slate-500">{subtitle}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export type BadgeTone = "neutral" | "ok" | "warn" | "bad" | "info";

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: "border-slate-200 bg-slate-50 text-slate-600",
  ok: "border-teal-200 bg-teal-50 text-teal-800",
  warn: "border-amber-200 bg-amber-50 text-amber-800",
  bad: "border-red-200 bg-red-50 text-red-700",
  info: "border-sky-200 bg-sky-50 text-sky-800",
};

export function Badge({ tone = "neutral", children }: { tone?: BadgeTone; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${BADGE_TONES[tone]}`}>
      {children}
    </span>
  );
}

/** KPI tile — the dashboard's numbers, one consistent shape everywhere. */
export function Stat({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: "neutral" | "ok" | "warn" | "bad";
}) {
  const valueCls =
    tone === "bad" ? "text-red-700" : tone === "warn" ? "text-amber-700" : tone === "ok" ? "text-teal-800" : "text-slate-900";
  return (
    <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-4 py-3">
      <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">{label}</div>
      <div className={`mt-1 text-[1.35rem] font-bold leading-none tracking-tight ${valueCls}`}>{value}</div>
      {sub && <div className="mt-1.5 text-xs leading-snug text-slate-500">{sub}</div>}
    </div>
  );
}

/** Friendly empty state for registers and lists with no rows yet. */
export function EmptyState({ title, body, children }: { title: string; body?: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-5 py-8 text-center">
      <p className="text-sm font-medium text-slate-700">{title}</p>
      {body && <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">{body}</p>}
      {children && <div className="mt-4 flex justify-center gap-2">{children}</div>}
    </div>
  );
}

/** Loading placeholder — same footprint as the content it replaces, so
 *  pages never flash an empty state while data loads. */
export function LoadingCard({ lines = 3 }: { lines?: number }) {
  return (
    <Card className="p-5">
      <div className="h-4 w-40 animate-pulse rounded bg-slate-100" />
      <div className="mt-4 space-y-2.5">
        {Array.from({ length: lines }).map((_, i) => (
          <div key={i} className="h-3 animate-pulse rounded bg-slate-100" style={{ width: `${92 - i * 9}%` }} />
        ))}
      </div>
    </Card>
  );
}

/** Table helpers for pages that build tables by hand (kept in sync with
 *  the scoped table styles in globals.css). */
export const tableWrapCls = "overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.04)]";
export const thCls =
  "px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400 border-b border-slate-200 bg-slate-50";
export const tdCls = "px-3 py-2.5 text-sm text-slate-700 border-b border-slate-100 align-top";

export const btnPrimary =
  "inline-flex items-center justify-center rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50";
export const btnSecondary =
  "inline-flex items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 hover:border-slate-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50";
export const btnDanger =
  "inline-flex items-center justify-center rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 shadow-sm transition hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:opacity-50";
export const inputCls =
  "w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15";
export const labelCls = "mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500";
