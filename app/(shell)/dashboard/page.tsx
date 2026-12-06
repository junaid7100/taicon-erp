"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, Stat, Badge, LoadingCard, btnPrimary } from "@/components/ui";
import { ChartCard, MoneyTrendChart, PayrollTrendChart, EquipmentTrendChart, AttendanceTrendChart, DonutChart, CHART } from "@/components/charts";
import { formatRiyadh } from "@/lib/dates";

interface DashboardKpi { label: string; value: string; sub?: string; href?: string }
interface DashboardItem { label: string; detail?: string; href?: string; tone?: "ok" | "warn" | "bad" }
interface DashboardSection { id: string; title: string; subtitle: string; href?: string; kpis: DashboardKpi[]; items?: DashboardItem[] }
interface DashboardData {
  role: string;
  user: { name: string; username: string };
  month: string;
  monthLabel: string;
  sections: DashboardSection[];
  counts: { companies: number; projects: number; users: number; pendingApprovals: number; auditEvents: number };
  recentActivity: { id: string; summary: string; actor_name: string; created_at: string; action: string }[];
}

interface Trends {
  money?: { label: string; in: number; out: number; net: number }[];
  payroll?: { label: string; totalNet: number }[];
  equipment?: { label: string; used: number; idle: number; down: number }[];
  attendance?: { label: string; present: number; absent: number }[];
}

interface DocCounts { total: number; expired: number; urgent: number; expiringSoon: number; expiresToday: number; normal: number }

const ROLE_TITLE: Record<string, string> = {
  HR: "HR view",
  FINANCE: "Finance view",
  ADMIN: "Admin view",
  CHIEF_ADMIN: "Chief Admin view",
};

const ROLE_SUBTITLE: Record<string, string> = {
  HR: "Workforce, attendance gaps, missing documents and expiry alerts.",
  FINANCE: "Petty cash, expenses, advances, payroll, vendor balances, P&L and money in / out.",
  ADMIN: "Equipment utilisation, timesheets, compliance expiry, stock, issued items and structure progress.",
  CHIEF_ADMIN: "Cross-company KPIs, financial summary, workforce, utilisation, approvals, expiry alerts, P&L and audit activity.",
};

function kpiTone(k: DashboardKpi): "neutral" | "ok" | "warn" | "bad" {
  const v = k.value.toLowerCase();
  if (v.includes("expired") || v.includes("overdue") || v.includes("missing")) return "warn";
  return "neutral";
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [trends, setTrends] = useState<Trends | null>(null);
  const [docCounts, setDocCounts] = useState<DocCounts | null>(null);
  const [loadError, setLoadError] = useState("");
  const [today] = useState(() => new Date());

  const load = () => {
    setLoadError("");
    // A failed or timed-out fetch must never leave the eternal skeleton
    // (Chunk 14 fix — /api/dashboard took 75s live and the page sat on
    // "Loading your dashboard…" forever): 30s is generous for an
    // endpoint that should now answer in seconds; past that, show the
    // error with a retry instead of the skeleton.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    fetch("/api/dashboard", { signal: ctrl.signal })
      .then(async (r) => {
        if (!r.ok) throw new Error(`Dashboard failed (${r.status})`);
        setData(await r.json());
      })
      .catch((e) => {
        setLoadError(
          e?.name === "AbortError"
            ? "The dashboard took too long to load (over 30 seconds). Please try again."
            : "Could not load the dashboard. Please try again."
        );
      })
      .finally(() => clearTimeout(timer));
    fetch("/api/reports/trends?months=6").then((r) => (r.ok ? r.json() : null)).then((d) => d && setTrends(d)).catch(() => {});
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  // Expiry donut only for the roles that may see HR documents.
  useEffect(() => {
    if (!data || (data.role !== "HR" && data.role !== "CHIEF_ADMIN")) return;
    fetch("/api/hr/documents").then((r) => (r.ok ? r.json() : null)).then((d) => d && setDocCounts(d.counts)).catch(() => {});
  }, [data]);

  const dateLine = new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Riyadh",
  }).format(today).toUpperCase();

  if (!data) {
    return (
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{dateLine}</p>
        <PageHeader title="Dashboard" subtitle={loadError ? "Dashboard could not be loaded" : "Loading your dashboard…"} />
        {loadError ? (
          <Card className="border-red-200 bg-red-50 p-5">
            <p className="text-sm font-medium text-red-800">{loadError}</p>
            <p className="mt-1 text-sm text-red-700">The figures and charts below did not load. Your data is safe — this is a loading problem, not a data problem.</p>
            <button type="button" className={`${btnPrimary} mt-3`} onClick={load}>Try again</button>
          </Card>
        ) : (
          <LoadingCard lines={4} />
        )}
      </div>
    );
  }

  const moneyEmpty = !trends?.money || trends.money.every((m) => m.in === 0 && m.out === 0);
  const payrollEmpty = !trends?.payroll || trends.payroll.every((m) => m.totalNet === 0);
  const equipEmpty = !trends?.equipment || trends.equipment.every((m) => m.used === 0 && m.idle === 0 && m.down === 0);
  const attendEmpty = !trends?.attendance || trends.attendance.every((m) => m.present === 0 && m.absent === 0);
  const hasCharts = trends !== null && (trends.money || trends.payroll || trends.equipment || trends.attendance || docCounts !== null);

  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-400">{dateLine}</p>
      <PageHeader
        title={`Good afternoon, ${data.user.name}`}
        subtitle={`${ROLE_TITLE[data.role] ?? "Dashboard"} — ${ROLE_SUBTITLE[data.role] ?? ""} All figures are live from the registers for ${data.monthLabel}.`}
      />

      {hasCharts && (
        <div className="mb-6 grid grid-cols-1 gap-4 xl:grid-cols-2">
          {trends?.money && (
            <ChartCard title="Money in vs out" subtitle="Last 6 months, all companies" empty={moneyEmpty}>
              <MoneyTrendChart data={trends.money} />
            </ChartCard>
          )}
          {trends?.payroll && (
            <ChartCard title="Payroll totals" subtitle="Net payroll per month, last 6 months" empty={payrollEmpty}>
              <PayrollTrendChart data={trends.payroll} />
            </ChartCard>
          )}
          {trends?.equipment && (
            <ChartCard title="Equipment days" subtitle="Used, idle and down days per month, last 6 months" empty={equipEmpty}>
              <EquipmentTrendChart data={trends.equipment} />
            </ChartCard>
          )}
          {trends?.attendance && (
            <ChartCard title="Attendance" subtitle="Present vs absent days per month, last 6 months" empty={attendEmpty}>
              <AttendanceTrendChart data={trends.attendance} />
            </ChartCard>
          )}
          {docCounts && (
            <ChartCard
              title="Document expiry"
              subtitle="Employee documents by expiry state, right now"
              empty={docCounts.total === 0}
              action={<Link href="/hr/documents" className="text-sm font-medium text-teal-700 hover:text-teal-800">View documents →</Link>}
            >
              <DonutChart
                centerLabel="documents"
                data={[
                  { name: "Normal", value: docCounts.normal, color: CHART.teal },
                  { name: "Expiring soon", value: docCounts.expiringSoon, color: CHART.amber },
                  { name: "Urgent", value: docCounts.urgent, color: "#ea580c" },
                  { name: "Expires today", value: docCounts.expiresToday, color: CHART.red },
                  { name: "Expired", value: docCounts.expired, color: "#991b1b" },
                ]}
              />
            </ChartCard>
          )}
        </div>
      )}

      {data.sections.map((s) => (
        <Card key={s.id} className="mb-4 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">{s.title}</h2>
            {s.href && (
              <Link href={s.href} className="text-sm font-medium text-teal-700 hover:text-teal-800">View →</Link>
            )}
          </div>
          <p className="mt-0.5 text-sm text-slate-500">{s.subtitle}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {s.kpis.map((k) => {
              const tile = <Stat label={k.label} value={k.value} sub={k.sub} tone={kpiTone(k)} />;
              return k.href ? (
                <Link key={k.label} href={k.href} className="block rounded-xl transition hover:ring-2 hover:ring-teal-600/20">
                  {tile}
                </Link>
              ) : (
                <div key={k.label}>{tile}</div>
              );
            })}
          </div>
          {s.items && s.items.length > 0 && (
            <ul className="mt-4 space-y-2">
              {s.items.map((it, i) => {
                const tone = it.tone === "bad" ? "bad" : it.tone === "warn" ? "warn" : it.tone === "ok" ? "ok" : "neutral";
                const row = (
                  <li className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 px-3 py-2 text-sm">
                    <Badge tone={tone}>{it.tone === "bad" ? "Attention" : it.tone === "warn" ? "Watch" : it.tone === "ok" ? "OK" : "Note"}</Badge>
                    <span className="font-medium text-slate-800">{it.label}</span>
                    {it.detail && <span className="text-slate-500">{it.detail}</span>}
                  </li>
                );
                return it.href ? (
                  <Link key={i} href={it.href} className="block rounded-xl transition hover:ring-2 hover:ring-teal-600/20">
                    {row}
                  </Link>
                ) : (
                  <div key={i}>{row}</div>
                );
              })}
            </ul>
          )}
          {s.items && s.items.length === 0 && (
            <p className="mt-4 text-sm text-slate-400">Nothing to show here.</p>
          )}
        </Card>
      ))}

      <Card className="mb-4 p-5">
        <h2 className="text-[15px] font-semibold tracking-tight text-slate-900">Recent activity</h2>
        <p className="text-sm text-slate-500">The latest audit-trail events.</p>
        {data.recentActivity.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">No activity recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100">
            {data.recentActivity.map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                <span className="text-slate-700">{a.summary}</span>
                <span className="shrink-0 text-xs text-slate-400">{formatRiyadh(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
        <Link href="/administration/audit" className="mt-4 inline-block text-sm font-medium text-teal-700 hover:text-teal-800">View all →</Link>
      </Card>
      <p className="mt-5 text-xs text-slate-400">
        {data.counts.companies} {data.counts.companies === 1 ? "company" : "companies"} · {data.counts.projects} projects · {data.counts.users} active users · {data.counts.pendingApprovals} approval request(s) pending · {data.counts.auditEvents} audit events
      </p>
    </div>
  );
}
