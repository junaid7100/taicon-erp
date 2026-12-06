"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader } from "@/components/ui";
import { formatRiyadh } from "@/lib/dates";

interface DashboardData {
  kpis: { label: string; value: string; sub: string; href: string }[];
  counts: { companies: number; projects: number; users: number; pendingApprovals: number; auditEvents: number };
  recentActivity: { id: string; summary: string; actor_name: string; created_at: string; action: string }[];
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

  return (
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{dateLine}</p>
      <PageHeader
        title="Good afternoon"
        subtitle="Chief Admin view of all companies: performance, cash movement, workforce readiness, and the actions that need your attention."
      />
      <div className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(data?.kpis || []).map((k) => (
          <Link key={k.label} href={k.href}>
            <Card className="p-4 hover:border-teal-600">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-400">{k.label}</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">{k.value}</div>
              <div className="text-xs text-slate-500">{k.sub}</div>
            </Card>
          </Link>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Cash flow overview</h2>
          <p className="text-sm text-slate-500">Money in and money out · in SAR 0 · out SAR 0</p>
          <p className="mt-4 rounded-lg bg-slate-50 p-4 text-sm text-slate-500">
            No transactions yet. Cash movement and profitability charts appear once
            Finance records money in / out (Chunk 7).
          </p>
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Profitability snapshot</h2>
          <p className="text-sm text-slate-500">P&amp;L to date · Margin 0.0%</p>
          <dl className="mt-4 space-y-1 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Revenue recognized</dt><dd>SAR 0</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Direct &amp; operational costs</dt><dd>SAR 0</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Company G&amp;A</dt><dd>SAR 0</dd></div>
            <div className="flex justify-between font-medium"><dt>Profit after company G&amp;A</dt><dd>SAR 0</dd></div>
          </dl>
          <Link href="/reports/consolidated" className="mt-3 inline-block text-sm font-medium text-teal-700">Details →</Link>
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Recent activity</h2>
          <p className="text-sm text-slate-500">The latest finance and operations records you can open.</p>
          {(data?.recentActivity || []).length === 0 ? (
            <p className="mt-3 text-sm text-slate-400">No activity recorded yet.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {data!.recentActivity.map((a) => (
                <li key={a.id} className="flex justify-between gap-2 text-sm">
                  <span className="text-slate-700">{a.summary}</span>
                  <span className="shrink-0 text-xs text-slate-400">{formatRiyadh(a.created_at)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link href="/administration/audit" className="mt-3 inline-block text-sm font-medium text-teal-700">View all →</Link>
        </Card>
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Needs attention</h2>
          <p className="mt-2 text-sm text-slate-600">
            {data ? `${data.counts.auditEvents} audit events recorded — review the trail in Administration.` : "Loading…"}
          </p>
          <p className="mt-1 text-sm text-slate-600">
            {data ? `${data.counts.pendingApprovals} approval request(s) pending.` : ""}
          </p>
          <Link href="/administration/approvals" className="mt-3 inline-block text-sm font-medium text-teal-700">Review approvals →</Link>
        </Card>
      </div>
      {data && (
        <p className="mt-5 text-xs text-slate-400">
          {data.counts.companies} {data.counts.companies === 1 ? "company" : "companies"} · {data.counts.projects} projects · {data.counts.users} active users
        </p>
      )}
    </div>
  );
}
