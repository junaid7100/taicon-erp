"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { ChartCard, AttendanceTrendChart } from "@/components/charts";

interface Totals {
  employeeId: string; employeeCode: string | null; employeeName: string | null;
  presentDays: number; absentDays: number; attendanceRate: number | null;
  overtimeHours: number; overtimeAmount: number; fridayDuties: number; fridayAmount: number;
  watchmanDuties: number; watchmanDoubleDays: number; watchmanAmount: number;
  unpricedOvertimeHours: number; unpricedWatchmanDays: number;
}
interface Option { id: string; name?: string; company_id?: string }

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function MonthlyAttendancePage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [companyId, setCompanyId] = useState("");
  const [companies, setCompanies] = useState<Option[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [projectId, setProjectId] = useState("");
  const [totals, setTotals] = useState<Totals[]>([]);
  const [trends, setTrends] = useState<{ label: string; present: number; absent: number }[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ month });
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    fetch(`/api/hr/attendance/monthly?${q}`).then((r) => r.json()).then((d) => setTotals(d.totals || [])).catch(() => {}).finally(() => setLoading(false));
  }, [month, companyId, projectId]);
  useEffect(() => {
    const q = new URLSearchParams({ months: "6" });
    if (companyId) q.set("companyId", companyId);
    fetch(`/api/reports/trends?${q}`).then((r) => r.json()).then((d) => setTrends(d.attendance || [])).catch(() => {});
  }, [companyId]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => { setCompanies(d.companies || []); if (d.companies?.[0]) setCompanyId(d.companies[0].id); }).catch(() => {});
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const monthLabel = `${MONTH_SHORT[Number(month.split("-")[1]) - 1] || ""} ${month.split("-")[0]}`;
  const companyProjects = projects.filter((p) => !companyId || p.company_id === companyId);
  const sum = (f: (t: Totals) => number) => totals.reduce((s, t) => s + f(t), 0);

  return (
    <div>
      <PageHeader title="Monthly attendance" subtitle={`${monthLabel} · Present days, absent days, attendance rate, OT hours, Friday duties, watchman duties (spec §6).`}>
        <Link className={btnSecondary} href="/hr/attendance">Daily attendance</Link>
        <a className={btnSecondary} href={`/api/exports/hr?format=csv&kind=attendance&month=${month}`}>CSV</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=xlsx&kind=attendance&month=${month}`}>Excel</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=pdf&kind=attendance&month=${month}`}>PDF</a>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Attendance trend" subtitle="Present vs absent days, last 6 months" empty={trends.length === 0 || trends.every((t) => t.present + t.absent === 0)}>
          <AttendanceTrendChart data={trends} />
        </ChartCard>
      </div>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Month</label>
            <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects / company level</option>
              {companyProjects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([
          ["Present days", sum((t) => t.presentDays)], ["Absent days", sum((t) => t.absentDays)],
          ["OT hours", sum((t) => t.overtimeHours)], ["Friday duties", sum((t) => t.fridayDuties)],
          ["Watchman duties", sum((t) => t.watchmanDuties)], ["Watchman double days", sum((t) => t.watchmanDoubleDays)],
          ["Overtime (SAR)", sum((t) => t.overtimeAmount)], ["Watchman (SAR)", sum((t) => t.watchmanAmount)],
        ] as [string, number][]).map(([label, n]) => (
          <Card key={label} className="p-4"><p className="text-xs text-slate-500">{label}</p><p className="text-2xl font-bold text-slate-900">{n}</p></Card>
        ))}
      </div>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading monthly attendance…</Card>
      ) : totals.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No employees in this company yet.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Employee</th>
                <th className="px-4 py-3">Present</th>
                <th className="px-4 py-3">Absent</th>
                <th className="px-4 py-3">Rate</th>
                <th className="px-4 py-3">OT hours</th>
                <th className="px-4 py-3">OT (SAR)</th>
                <th className="px-4 py-3">Friday</th>
                <th className="px-4 py-3">Friday (SAR)</th>
                <th className="px-4 py-3">Watchman</th>
                <th className="px-4 py-3">Watchman (SAR)</th>
              </tr>
            </thead>
            <tbody>
              {totals.map((t) => (
                <tr key={t.employeeId} className="border-b border-slate-100">
                  <td className="px-4 py-3">
                    <Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${t.employeeId}`}>{t.employeeName}</Link>
                    <p className="text-xs text-slate-500">{t.employeeCode}</p>
                  </td>
                  <td className="px-4 py-3">{t.presentDays}</td>
                  <td className="px-4 py-3">{t.absentDays}</td>
                  <td className="px-4 py-3">{t.attendanceRate === null ? "—" : `${t.attendanceRate}%`}</td>
                  <td className="px-4 py-3">{t.overtimeHours}{t.unpricedOvertimeHours > 0 && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t.unpricedOvertimeHours}h unpriced</span>}</td>
                  <td className="px-4 py-3">SAR {t.overtimeAmount}</td>
                  <td className="px-4 py-3">{t.fridayDuties}</td>
                  <td className="px-4 py-3">SAR {t.fridayAmount}</td>
                  <td className="px-4 py-3">{t.watchmanDuties}{t.watchmanDoubleDays > 0 && <span className="ml-1 text-xs text-slate-500">({t.watchmanDoubleDays} double)</span>}</td>
                  <td className="px-4 py-3">SAR {t.watchmanAmount}{t.unpricedWatchmanDays > 0 && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t.unpricedWatchmanDays} unpriced</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <p className="mt-3 text-xs text-slate-500">
        Only days with a recorded attendance entry count — a day with no record is neither present nor absent. Friday duty defaults to Base ÷ 30 per day unless Finance enters an amount; watchman double duty is always SAR 1,200 per day (spec §6.1).
      </p>
    </div>
  );
}
