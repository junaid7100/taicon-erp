"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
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

function toneCls(tone?: string) {
  if (tone === "bad") return "border-red-200 bg-red-50";
  if (tone === "warn") return "border-amber-200 bg-amber-50";
  if (tone === "ok") return "border-teal-200 bg-teal-50";
  return "border-slate-200 bg-white";
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [today] = useState(() => new Date());

  useEffect(() => {
    fetch("/api/dashboard").then((r) => r.json()).then(setData).catch(() => {});
  }, []);

  const dateLine = new Intl.DateTimeFormat("en-GB", {
    weekday: "long", day: "2-digit", month: "long", year: "numeric", timeZone: "Asia/Riyadh",
  }).format(today).toUpperCase();

  // Loading state — never flash an empty dashboard before the data loads.
  if (!data) {
    return (
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{dateLine}</p>
        <PageHeader title="Dashboard" subtitle="Loading your dashboard…" />
        <Card className="p-5">
          <p className="text-sm text-slate-500">Loading dashboard…</p>
        </Card>
      </div>
    );
  }

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{dateLine}</p>
      <PageHeader
        title={`Good afternoon, ${data.user.name}`}
        subtitle={`${ROLE_TITLE[data.role] ?? "Dashboard"} — ${ROLE_SUBTITLE[data.role] ?? ""} All figures are live from the registers for ${data.monthLabel}.`}
      />
      {data.sections.map((s) => (
        <Card key={s.id} className="mb-5 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold text-slate-900">{s.title}</h2>
            {s.href && (
              <Link href={s.href} className="text-sm font-medium text-teal-700">View →</Link>
            )}
          </div>
          <p className="mt-0.5 text-sm text-slate-500">{s.subtitle}</p>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {s.kpis.map((k) => {
              const inner = (
                <>
                  <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{k.label}</div>
                  <div className="mt-1 text-xl font-bold text-slate-900">{k.value}</div>
                  {k.sub && <div className="text-xs text-slate-500">{k.sub}</div>}
                </>
              );
              return k.href ? (
                <Link key={k.label} href={k.href} className="rounded-lg border border-slate-200 bg-slate-50 p-3 hover:border-teal-600">
                  {inner}
                </Link>
              ) : (
                <div key={k.label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  {inner}
                </div>
              );
            })}
          </div>
          {s.items && s.items.length > 0 && (
            <ul className="mt-4 space-y-2">
              {s.items.map((it, i) => {
                const row = (
                  <li key={i} className={`rounded-lg border px-3 py-2 text-sm ${toneCls(it.tone)}`}>
                    <span className="font-medium text-slate-800">{it.label}</span>
                    {it.detail && <span className="text-slate-600"> — {it.detail}</span>}
                  </li>
                );
                return it.href ? (
                  <Link key={i} href={it.href} className="block">
                    {row}
                  </Link>
                ) : row;
              })}
            </ul>
          )}
          {s.items && s.items.length === 0 && (
            <p className="mt-4 text-sm text-slate-400">Nothing to show here.</p>
          )}
        </Card>
      ))}
      <Card className="mb-5 p-5">
        <h2 className="font-semibold text-slate-900">Recent activity</h2>
        <p className="text-sm text-slate-500">The latest audit-trail events.</p>
        {data.recentActivity.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">No activity recorded yet.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {data.recentActivity.map((a) => (
              <li key={a.id} className="flex justify-between gap-2 text-sm">
                <span className="text-slate-700">{a.summary}</span>
                <span className="shrink-0 text-xs text-slate-400">{formatRiyadh(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
        <Link href="/administration/audit" className="mt-3 inline-block text-sm font-medium text-teal-700">View all →</Link>
      </Card>
      <p className="mt-5 text-xs text-slate-400">
        {data.counts.companies} {data.counts.companies === 1 ? "company" : "companies"} · {data.counts.projects} projects · {data.counts.users} active users · {data.counts.pendingApprovals} approval request(s) pending · {data.counts.auditEvents} audit events
      </p>
    </div>
  );
}
