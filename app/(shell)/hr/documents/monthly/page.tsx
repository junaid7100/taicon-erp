"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls } from "@/components/ui";
import { CHART, ChartCard, DonutChart } from "@/components/charts";
import { formatDateShort } from "@/lib/dates";

interface Doc {
  id: string; employee_id: string; employee_name: string | null; employee_code: string | null;
  document_type_label: string | null; expiry_date: string | null; state: string;
}

const STATE_STYLE: Record<string, string> = {
  Normal: "bg-teal-50 text-teal-700",
  "Expiring Soon": "bg-amber-50 text-amber-700",
  Urgent: "bg-orange-50 text-orange-700",
  "Expires Today": "bg-red-50 text-red-700",
  Expired: "bg-red-100 text-red-800",
};

export default function ExpiryTimelinePage() {
  const now = new Date();
  const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(currentMonth);
  const [summary, setSummary] = useState({ due: 0, employeesAffected: 0, lapsed: 0, stillValid: 0 });
  const [byDay, setByDay] = useState<Record<string, Doc[]>>({});
  const [lapsed, setLapsed] = useState<Doc[]>([]);

  useEffect(() => {
    fetch(`/api/hr/expiry?month=${month}`).then((r) => r.json()).then((d) => {
      setSummary(d.summary || { due: 0, employeesAffected: 0, lapsed: 0, stillValid: 0 });
      setByDay(d.byDay || {});
      setLapsed(d.lapsed || []);
    }).catch(() => {});
  }, [month]);

  // Month label formatted from the "YYYY-MM" string itself, never through
  // a Date: `new Date("2026-12-01T00:00:00").toLocaleDateString(...,
  // timeZone: "Asia/Riyadh")` shifted the month back to "Nov 2026" for
  // browsers in timezones east of Riyadh (e.g. Asia/Karachi, UTC+5 —
  // 1 Dec 00:00 local is 30 Nov 22:00 in Riyadh). A plain lookup cannot
  // shift, so heading, body and picker always agree, for any month.
  const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthLabel = `${MONTH_SHORT[Number(month.split("-")[1]) - 1] || ""} ${month.split("-")[0]}`;
  const days = Object.keys(byDay).sort();

  return (
    <div>
      <PageHeader title="Expiry timeline" subtitle={`${monthLabel} · documents due this month, employees affected, lapsed and still valid (spec §5.3, 30-day alerts).`}>
        <Link className={btnSecondary} href="/hr/documents">All documents</Link>
        <a className={btnSecondary} href={`/api/exports/hr?format=csv&kind=expiry&month=${month}`}>CSV</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=xlsx&kind=expiry&month=${month}`}>Excel</a>
        <a className={btnSecondary} href={`/api/exports/hr?format=pdf&kind=expiry&month=${month}`}>PDF</a>
      </PageHeader>

      <div className="mb-5">
        <ChartCard title="Documents due this month" empty={summary.due + summary.stillValid + summary.lapsed === 0}>
          <DonutChart
            centerLabel="documents"
            data={[
              { name: "Still valid", value: summary.stillValid, color: CHART.teal },
              { name: "Due", value: summary.due, color: CHART.amber },
              { name: "Lapsed", value: summary.lapsed, color: CHART.red },
            ]}
          />
        </ChartCard>
      </div>

      <Card className="mb-5 p-4">
        <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Month</label>
        <input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} />
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([
          ["Documents due", summary.due], ["Employees affected", summary.employeesAffected],
          ["Lapsed", summary.lapsed], ["Still valid", summary.stillValid],
        ] as [string, number][]).map(([label, n]) => (
          <Card key={label} className="p-4"><p className="text-xs text-slate-500">{label}</p><p className="text-2xl font-bold text-slate-900">{n}</p></Card>
        ))}
      </div>

      {days.length === 0 ? (
        <Card className="mb-5 p-6 text-sm text-slate-500">No documents fall due in {monthLabel}. Every active document stays valid across this period.</Card>
      ) : (
        <Card className="mb-5 p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Daily expiry</h2>
          {days.map((day) => (
            <div key={day} className="mb-4 last:mb-0">
              <h3 className="text-sm font-medium text-slate-900">{formatDateShort(day)}</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {byDay[day].map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-2 text-slate-600">
                    <Link className="font-medium text-teal-700 hover:underline" href={`/hr/employees/${d.employee_id}`}>{d.employee_name} ({d.employee_code})</Link>
                    <span>— {d.document_type_label}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATE_STYLE[d.state] || ""}`}>{d.state}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Card>
      )}

      {lapsed.length > 0 && (
        <Card className="border-red-200 bg-red-50 p-5">
          <h2 className="text-sm font-semibold text-red-800">Lapsed before {monthLabel} ({lapsed.length})</h2>
          <ul className="mt-2 space-y-1 text-sm text-red-800">
            {lapsed.map((d) => (
              <li key={d.id}><Link className="font-medium hover:underline" href={`/hr/employees/${d.employee_id}`}>{d.employee_name} ({d.employee_code})</Link> — {d.document_type_label}, expired {formatDateShort(d.expiry_date)}</li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
