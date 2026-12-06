"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface Row {
  id: string; equipment_code: string; registration_no: string | null; type_label: string | null;
  ownership: string; vendor_name: string | null; project_name: string | null;
  usedDays: number; billableDays: number; idleDays: number; downDays: number; offHireDays: number;
  recordedDays: number; utilisation: number | null;
}
interface Option { id: string; name?: string; company_id?: string }

export default function MonthlyEquipmentAttendancePage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [totals, setTotals] = useState({ equipment: 0, usedDays: 0, idleDays: 0, downDays: 0, offHireDays: 0, recordedDays: 0 });
  const [monthLabel, setMonthLabel] = useState("");
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const [projectId, setProjectId] = useState("");
  const [projects, setProjects] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ month, ...(projectId ? { projectId } : {}) }).toString();
    fetch(`/api/equipment/attendance/monthly?${q}`).then((r) => r.json()).then((d) => {
      setRows(d.equipment || []);
      setTotals(d.totals || { equipment: 0, usedDays: 0, idleDays: 0, downDays: 0, offHireDays: 0, recordedDays: 0 });
      setMonthLabel(d.monthLabel || month);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month, projectId]);
  useEffect(() => {
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  return (
    <div>
      <PageHeader title="Monthly equipment attendance" subtitle={`Used / Idle / Down days and utilisation for ${monthLabel || month} (spec §9.2). Utilisation = Used ÷ (Used + Idle + Down); off-hire days are excluded.`}>
        <Link className={btnSecondary} href="/equipment/attendance">Daily attendance</Link>
        <Link className={btnSecondary} href="/equipment/timesheets/monthly">Monthly timesheets</Link>
      </PageHeader>

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Month</label><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
          <div><label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
        </div>
      </Card>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5">
        <Card className="p-4"><p className="text-xs text-slate-500">Equipment</p><p className="text-2xl font-bold text-slate-900">{totals.equipment}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Used days</p><p className="text-2xl font-bold text-slate-900">{totals.usedDays}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Idle days</p><p className="text-2xl font-bold text-slate-900">{totals.idleDays}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Down (other)</p><p className="text-2xl font-bold text-slate-900">{totals.downDays}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Recorded days</p><p className="text-2xl font-bold text-slate-900">{totals.recordedDays}</p></Card>
      </div>

      <Card className="mb-5 p-4">
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-slate-500">No equipment registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Equipment</th><th className="py-2 pr-3">Used</th><th className="py-2 pr-3">Billable</th>
                <th className="py-2 pr-3">Idle</th><th className="py-2 pr-3">Down</th><th className="py-2 pr-3">Off-hire</th>
                <th className="py-2 pr-3">Recorded</th><th className="py-2">Utilisation</th>
              </tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3 font-medium">{r.equipment_code}<br /><span className="text-xs font-normal text-slate-500">{r.type_label} · {r.registration_no || "—"}</span></td>
                    <td className="py-2 pr-3">{r.usedDays}</td>
                    <td className="py-2 pr-3">{r.billableDays}</td>
                    <td className="py-2 pr-3">{r.idleDays}</td>
                    <td className="py-2 pr-3">{r.downDays}</td>
                    <td className="py-2 pr-3">{r.offHireDays}</td>
                    <td className="py-2 pr-3">{r.recordedDays}</td>
                    <td className="py-2 font-medium">{r.utilisation === null ? "—" : `${r.utilisation.toFixed(2)}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-3 text-xs text-slate-500">Only days with a recorded entry count. Days with no entry are not counted as used, idle or down.</p>
      </Card>
    </div>
  );
}
