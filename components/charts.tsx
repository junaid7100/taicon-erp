// Chart library for the ERP (Chunk 14). Recharts, one restrained palette:
// teal accent, slate neutrals, amber/red only for warn/bad. Every chart
// reads real API data — nothing here invents numbers. All components are
// client-side; pages pass already-fetched data in.
"use client";

import type { ReactNode } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  AreaChart,
  BarChart,
  PieChart,
  Bar,
  Line,
  Area,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from "recharts";
import { Card } from "@/components/ui";

export const CHART = {
  teal: "#0f766e",
  tealLight: "#99f6e4",
  slate: "#94a3b8",
  slateDark: "#334155",
  amber: "#d97706",
  red: "#dc2626",
  redLight: "#fca5a5",
  sky: "#0284c7",
  grid: "#f1f5f9",
  tick: "#94a3b8",
} as const;

/** Compact SAR formatting for axis ticks (SAR 25.0k, SAR 1.2m). */
export function fmtSarCompact(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `SAR ${(n / 1_000_000).toFixed(1)}m`;
  if (abs >= 1_000) return `SAR ${(n / 1_000).toFixed(1)}k`;
  return `SAR ${n}`;
}

export function fmtSar(n: number): string {
  return `SAR ${n.toLocaleString("en-GB", { maximumFractionDigits: 2 })}`;
}

const tooltipStyle = {
  background: "#fff",
  border: "1px solid #e2e8f0",
  borderRadius: "0.75rem",
  boxShadow: "0 4px 16px rgba(15,23,42,0.08)",
  fontSize: "0.8125rem",
  padding: "0.5rem 0.75rem",
} as const;

function axisProps() {
  return {
    tickLine: false,
    axisLine: false,
    tick: { fontSize: 11, fill: CHART.tick },
  } as const;
}

/** Card that wraps every chart: title, subtitle, and an honest empty state
 *  when the series has no data yet (never a fake chart). */
export function ChartCard({
  title,
  subtitle,
  children,
  empty,
  emptyText = "No data in this period yet — figures appear here as records are added.",
  action,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  empty?: boolean;
  emptyText?: string;
  action?: ReactNode;
}) {
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold tracking-tight text-slate-900">{title}</h3>
          {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      {empty ? (
        <div className="flex h-[220px] items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center">
          <p className="max-w-sm text-sm text-slate-500">{emptyText}</p>
        </div>
      ) : (
        children
      )}
    </Card>
  );
}

function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <div className="mt-3 flex flex-wrap gap-4">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-1.5 text-xs text-slate-500">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: it.color }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

/** Money in / out bars with a net line, one point per month. */
export function MoneyTrendChart({ data }: { data: { label: string; in: number; out: number; net: number }[] }) {
  return (
    <div>
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="label" {...axisProps()} />
            <YAxis {...axisProps()} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} width={44} />
            <Tooltip
              contentStyle={tooltipStyle}
              formatter={(value: unknown, name: unknown) => [fmtSar(Number(value)), name === "in" ? "Money in" : name === "out" ? "Money out" : "Net"]}
            />
            <Bar dataKey="in" fill={CHART.teal} radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Bar dataKey="out" fill={CHART.slate} radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Line type="monotone" dataKey="net" stroke={CHART.slateDark} strokeWidth={2} dot={false} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>
      <Legend
        items={[
          { label: "Money in", color: CHART.teal },
          { label: "Money out", color: CHART.slate },
          { label: "Net", color: CHART.slateDark },
        ]}
      />
    </div>
  );
}

/** Payroll net totals per month (area). */
export function PayrollTrendChart({ data }: { data: { label: string; totalNet: number }[] }) {
  return (
    <div className="h-[240px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="label" {...axisProps()} />
          <YAxis {...axisProps()} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} width={44} />
          <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => [fmtSar(Number(value)), "Net payroll"]} />
          <Area type="monotone" dataKey="totalNet" stroke={CHART.teal} fill={CHART.teal} fillOpacity={0.12} strokeWidth={2} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Equipment days per month, stacked used / idle / down. */
export function EquipmentTrendChart({ data }: { data: { label: string; used: number; idle: number; down: number }[] }) {
  return (
    <div>
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="label" {...axisProps()} />
            <YAxis {...axisProps()} allowDecimals={false} width={32} />
            <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown, name: unknown) => [`${value} days`, name === "used" ? "Used" : name === "idle" ? "Idle" : "Down"]} />
            <Bar dataKey="used" stackId="days" fill={CHART.teal} maxBarSize={28} />
            <Bar dataKey="idle" stackId="days" fill={CHART.amber} maxBarSize={28} />
            <Bar dataKey="down" stackId="days" fill={CHART.redLight} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legend
        items={[
          { label: "Used", color: CHART.teal },
          { label: "Idle", color: CHART.amber },
          { label: "Down", color: CHART.redLight },
        ]}
      />
    </div>
  );
}

/** Attendance present / absent days per month. */
export function AttendanceTrendChart({ data }: { data: { label: string; present: number; absent: number }[] }) {
  return (
    <div>
      <div className="h-[240px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="label" {...axisProps()} />
            <YAxis {...axisProps()} allowDecimals={false} width={32} />
            <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown, name: unknown) => [`${value} days`, name === "present" ? "Present" : "Absent"]} />
            <Bar dataKey="present" fill={CHART.teal} radius={[4, 4, 0, 0]} maxBarSize={28} />
            <Bar dataKey="absent" fill={CHART.redLight} radius={[4, 4, 0, 0]} maxBarSize={28} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legend
        items={[
          { label: "Present", color: CHART.teal },
          { label: "Absent", color: CHART.redLight },
        ]}
      />
    </div>
  );
}

/** Daily money in / out for one month (ledger / expenses monthly pages). */
export function DailyMoneyChart({ data }: { data: { date: string; moneyIn: number; moneyOut: number }[] }) {
  const short = data.map((d) => ({ ...d, label: d.date.slice(8) }));
  return (
    <div>
      <div className="h-[220px] w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={short} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART.grid} />
            <XAxis dataKey="label" {...axisProps()} interval="preserveStartEnd" />
            <YAxis {...axisProps()} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} width={44} />
            <Tooltip
              contentStyle={tooltipStyle}
              labelFormatter={(_, payload) => (payload?.[0]?.payload as { date?: string } | undefined)?.date ?? ""}
              formatter={(value: unknown, name: unknown) => [fmtSar(Number(value)), name === "moneyIn" ? "Money in" : "Money out"]}
            />
            <Bar dataKey="moneyIn" fill={CHART.teal} radius={[3, 3, 0, 0]} maxBarSize={18} />
            <Bar dataKey="moneyOut" fill={CHART.slate} radius={[3, 3, 0, 0]} maxBarSize={18} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <Legend
        items={[
          { label: "Money in", color: CHART.teal },
          { label: "Money out", color: CHART.slate },
        ]}
      />
    </div>
  );
}

/** Daily totals for one month (expenses monthly page): one bar per day. */
export function DailyTotalsChart({ data }: { data: { date: string; total: number }[] }) {
  const short = data.map((d) => ({ ...d, label: d.date.slice(8) }));
  return (
    <div className="h-[220px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={short} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} stroke={CHART.grid} />
          <XAxis dataKey="label" {...axisProps()} interval="preserveStartEnd" />
          <YAxis {...axisProps()} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} width={44} />
          <Tooltip
            contentStyle={tooltipStyle}
            labelFormatter={(_, payload) => (payload?.[0]?.payload as { date?: string } | undefined)?.date ?? ""}
            formatter={(value: unknown) => [fmtSar(Number(value)), "Total"]}
          />
          <Bar dataKey="total" fill={CHART.teal} radius={[3, 3, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Donut with a custom legend — used for expiry states and utilisation. */
export function DonutChart({
  data,
  centerLabel,
}: {
  data: { name: string; value: number; color: string }[];
  centerLabel?: string;
}) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex flex-col items-center gap-3 sm:flex-row sm:gap-5">
      <div className="relative h-[180px] w-[180px] shrink-0">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={58} outerRadius={82} paddingAngle={2} strokeWidth={0}>
              {data.map((d) => (
                <Cell key={d.name} fill={d.color} />
              ))}
            </Pie>
            <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown, name: unknown) => [`${value}`, typeof name === "string" ? name : ""]} />
          </PieChart>
        </ResponsiveContainer>
        {centerLabel && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-xl font-bold tracking-tight text-slate-900">{total}</span>
            <span className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{centerLabel}</span>
          </div>
        )}
      </div>
      <ul className="w-full space-y-1.5">
        {data.map((d) => (
          <li key={d.name} className="flex items-center justify-between gap-3 text-sm">
            <span className="flex min-w-0 items-center gap-2 text-slate-600">
              <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: d.color }} />
              <span className="truncate">{d.name}</span>
            </span>
            <span className="shrink-0 font-medium text-slate-900">
              {d.value}
              <span className="ml-1.5 text-xs font-normal text-slate-400">
                {total > 0 ? `${Math.round((d.value / total) * 100)}%` : "—"}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export interface HBarDatum {
  label: string;
  a: number;
  b?: number;
  aLabel?: string;
  bLabel?: string;
}

/** Horizontal bars — budget vs actual, progress vs claimed, stock levels.
 *  `a` is the accent series, `b` the neutral comparison series. Values are
 *  shown as plain numbers; pass `money` for SAR formatting. */
export function HBarChart({
  data,
  money = false,
  height,
}: {
  data: HBarDatum[];
  money?: boolean;
  height?: number;
}) {
  const fmt = (v: number) => (money ? fmtSarCompact(v) : `${v}`);
  const h = height ?? Math.max(140, data.length * 52 + 30);
  return (
    <div style={{ height: h }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical" margin={{ top: 0, right: 12, bottom: 0, left: 0 }}>
          <CartesianGrid horizontal={false} stroke={CHART.grid} />
          <XAxis type="number" {...axisProps()} tickFormatter={(v: number) => (money && Math.abs(v) >= 1000 ? `${Math.round(v / 1000)}k` : `${v}`)} />
          <YAxis type="category" dataKey="label" {...axisProps()} width={110} tick={{ fontSize: 12, fill: CHART.slateDark }} />
          <Tooltip
            contentStyle={tooltipStyle}
            formatter={(value: unknown, name: unknown, item?: unknown) => {
              const datum = (item as { payload?: HBarDatum } | undefined)?.payload;
              return [
                fmt(Number(value)),
                name === "a" ? datum?.aLabel ?? "Value" : datum?.bLabel ?? "Comparison",
              ];
            }}
          />
          <Bar dataKey="a" fill={CHART.teal} radius={[0, 4, 4, 0]} maxBarSize={18} />
          {data.some((d) => d.b !== undefined) && <Bar dataKey="b" fill={CHART.slate} radius={[0, 4, 4, 0]} maxBarSize={18} />}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
