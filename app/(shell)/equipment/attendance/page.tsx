"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Row {
  id: string; equipment_code: string; registration_no: string | null; type_label: string | null;
  ownership: string; vendor_name: string | null; project_name: string | null;
  attendance: { id: string; status_id: string; status_label: string | null; status_class: string; comment: string | null } | null;
}
interface Status { id: string; label: string; class: string }
interface Option { id: string; name?: string; company_id?: string }

export default function EquipmentAttendancePage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [statuses, setStatuses] = useState<Status[]>([]);
  const [projects, setProjects] = useState<Option[]>([]);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [projectId, setProjectId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draft, setDraft] = useState<Record<string, { statusId: string; comment: string }>>({});

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams({ date, ...(projectId ? { projectId } : {}) }).toString();
    fetch(`/api/equipment/attendance?${q}`).then((r) => r.json()).then((d) => {
      setRows(d.equipment || []);
      setStatuses(d.statuses || []);
      const next: Record<string, { statusId: string; comment: string }> = {};
      for (const e of d.equipment || []) {
        next[e.id] = { statusId: e.attendance?.status_id || "", comment: e.attendance?.comment || "" };
      }
      setDraft(next);
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [date, projectId]);
  useEffect(() => {
    fetch("/api/projects").then((r) => r.json()).then((d) => setProjects(d.projects || [])).catch(() => {});
  }, []);

  const save = async (equipmentId: string, code: string) => {
    setError(""); setNotice("");
    const d = draft[equipmentId];
    if (!d?.statusId) { setError("Choose a status first."); return; }
    const res = await fetch("/api/equipment/attendance", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId, date, projectId: projectId || undefined, statusId: d.statusId, comment: d.comment }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not save."); return; }
    setNotice(`Saved ${code} for ${formatDateShort(date)}${data.updated ? " (updated the existing entry)" : ""}.`);
    load();
  };

  const classLabel = (c: string) => c === "USED" ? "Used (billable)" : c === "USED_NON_BILLABLE" ? "Used (non-billable)" : c === "IDLE" ? "Idle expense" : c === "DOWN" ? "Down (other)" : "Off-hire";

  return (
    <div>
      <PageHeader title="Equipment attendance" subtitle="Attendance by date + project (spec §9.2). Each status counts as Used / Not used / Billable / Non-Billable / Idle (Expense) — the classification is configured in Master Data (Equipment statuses).">
        <Link className={btnSecondary} href="/equipment/attendance/monthly">Monthly view</Link>
        <Link className={btnSecondary} href="/equipment">Register</Link>
        <a className={btnSecondary} href={`/api/exports/equipment?format=csv&kind=attendance&month=${date.slice(0, 7)}`}>CSV</a>
        <a className={btnSecondary} href={`/api/exports/equipment?format=xlsx&kind=attendance&month=${date.slice(0, 7)}`}>Excel</a>
        <a className={btnSecondary} href={`/api/exports/equipment?format=pdf&kind=attendance&month=${date.slice(0, 7)}`}>PDF</a>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <Card className="mb-5 p-4">
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Date</label><input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All / company level</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
        </div>
        <p className="mt-3 text-xs text-slate-500">Re-entering a day updates the existing entry — it never duplicates. Statuses: {statuses.map((s) => `${s.label} (${classLabel(s.class)})`).join(" · ")}.</p>
      </Card>

      <Card className="mb-5 p-4">
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : rows.length === 0 ? <p className="text-sm text-slate-500">No equipment registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Equipment</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Counts as</th><th className="py-2 pr-3">Comment / reason</th><th className="py-2"></th>
              </tr></thead>
              <tbody>
                {rows.map((r) => {
                  const d = draft[r.id] || { statusId: "", comment: "" };
                  const chosen = statuses.find((s) => s.id === d.statusId);
                  return (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="py-2 pr-3 font-medium">{r.equipment_code}<br /><span className="text-xs font-normal text-slate-500">{r.type_label} · {r.registration_no || "—"} · {r.ownership === "RENTAL" ? "Rental" : "Owned"}</span></td>
                      <td className="py-2 pr-3">
                        <select className={inputCls} value={d.statusId} onChange={(e) => setDraft({ ...draft, [r.id]: { ...d, statusId: e.target.value } })}>
                          <option value="">Not recorded</option>
                          {statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                        </select>
                      </td>
                      <td className="py-2 pr-3 text-xs text-slate-600">{chosen ? classLabel(chosen.class) : r.attendance ? classLabel(r.attendance.status_class) : "—"}</td>
                      <td className="py-2 pr-3"><input className={inputCls} value={d.comment} onChange={(e) => setDraft({ ...draft, [r.id]: { ...d, comment: e.target.value } })} placeholder="Reason (breakdown, maintenance…)" /></td>
                      <td className="py-2 text-right"><button className={btnPrimary} onClick={async () => await save(r.id, r.equipment_code)}>{r.attendance ? "Update" : "Save"}</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
