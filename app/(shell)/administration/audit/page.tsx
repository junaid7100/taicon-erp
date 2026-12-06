"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatRiyadh } from "@/lib/dates";

interface Event { id: string; actor_name: string; actor_username: string | null; action: string; record_type: string; record_id: string | null; summary: string; created_at: string; old_value: string | null; new_value: string | null }

const ACTIONS = ["CREATE", "UPDATE", "DEACTIVATE", "REACTIVATE", "APPROVAL_REQUESTED", "APPROVE", "REJECT", "USER_CREATE", "USER_DEACTIVATE", "USER_ACTIVATE", "PASSWORD_RESET", "PASSWORD_CHANGE", "LOGIN"];
const RECORD_TYPES = ["Company", "Project", "MasterListValue", "User", "ApprovalRequest", "FileAsset"];

export default function AuditPage() {
  const [events, setEvents] = useState<Event[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [actors, setActors] = useState<string[]>([]);
  const [f, setF] = useState({ actor: "", action: "", recordType: "", recordId: "", from: "", to: "" });
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = (p = page) => {
    const q = new URLSearchParams({ page: String(p), ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) });
    fetch(`/api/audit?${q}`).then((r) => r.json()).then((d) => { setEvents(d.events || []); setTotal(d.total || 0); setPage(d.page || 1); setPages(d.pages || 1); setActors(d.actors || []); }).catch(() => {});
  };
  useEffect(() => { load(1); }, []);

  return (
    <div>
      <PageHeader title="Audit trail" subtitle="Every important action, with the real actor name and timestamp (+03). Click a row to see old / new values.">
        <a className={btnSecondary} href="/api/exports/audit?format=csv">Export CSV</a>
        <a className={btnSecondary} href="/api/exports/audit?format=xlsx">Export Excel</a>
        <a className={btnSecondary} href="/api/exports/audit?format=pdf">Export PDF</a>
      </PageHeader>
      <Card className="mb-4 p-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
          <div><label className={labelCls}>From</label><input type="date" className={inputCls} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></div>
          <div><label className={labelCls}>To</label><input type="date" className={inputCls} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></div>
          <div><label className={labelCls}>Actor</label><select className={inputCls} value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })}><option value="">All</option>{actors.map((a) => <option key={a}>{a}</option>)}</select></div>
          <div><label className={labelCls}>Record type</label><select className={inputCls} value={f.recordType} onChange={(e) => setF({ ...f, recordType: e.target.value })}><option value="">All</option>{RECORD_TYPES.map((t) => <option key={t}>{t}</option>)}</select></div>
          <div><label className={labelCls}>Action</label><select className={inputCls} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}><option value="">All</option>{ACTIONS.map((a) => <option key={a}>{a}</option>)}</select></div>
          <div><label className={labelCls}>Record ID</label><input className={inputCls} value={f.recordId} onChange={(e) => setF({ ...f, recordId: e.target.value })} /></div>
        </div>
        <div className="mt-3 flex gap-2">
          <button className={btnSecondary} onClick={() => load(1)}>Apply</button>
          <button className={btnSecondary} onClick={() => { setF({ actor: "", action: "", recordType: "", recordId: "", from: "", to: "" }); setTimeout(() => load(1), 0); }}>Clear</button>
        </div>
      </Card>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs uppercase text-slate-400"><th className="px-4 py-3">Date (+03)</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Record</th><th className="px-4 py-3">Summary</th></tr></thead>
          <tbody>
            {events.length === 0 && <tr><td colSpan={5} className="px-4 py-6 text-center text-slate-400">No audit events match these filters.</td></tr>}
            {events.map((e) => (
              <>
                <tr key={e.id} className="cursor-pointer border-b last:border-0 hover:bg-slate-50" onClick={() => setExpanded(expanded === e.id ? null : e.id)}>
                  <td className="px-4 py-3 text-slate-600">{formatRiyadh(e.created_at)}</td>
                  <td className="px-4 py-3 font-medium text-slate-800">{e.actor_name}</td>
                  <td className="px-4 py-3"><span className="rounded bg-slate-100 px-2 py-0.5 text-xs">{e.action}</span></td>
                  <td className="px-4 py-3 text-slate-600">{e.record_type}{e.record_id ? ` · ${e.record_id.slice(0, 8)}` : ""}</td>
                  <td className="px-4 py-3 text-slate-700">{e.summary}</td>
                </tr>
                {expanded === e.id && (e.old_value || e.new_value) && (
                  <tr key={e.id + "-detail"} className="border-b bg-slate-50">
                    <td colSpan={5} className="px-4 py-3 text-xs">
                      {e.old_value && <pre className="mb-2 overflow-x-auto rounded bg-white p-2 text-slate-600">Old: {e.old_value}</pre>}
                      {e.new_value && <pre className="overflow-x-auto rounded bg-white p-2 text-slate-600">New: {e.new_value}</pre>}
                    </td>
                  </tr>
                )}
              </>
            ))}
          </tbody>
        </table>
        <div className="flex items-center justify-between px-4 py-3 text-sm text-slate-500">
          <span>{total === 0 ? "0–0" : `${(page - 1) * 50 + 1}–${Math.min(page * 50, total)}`} of {total} records</span>
          <span className="flex gap-2">
            <button className={btnSecondary} disabled={page <= 1} onClick={() => load(page - 1)}>Previous</button>
            <span className="px-2 py-2">{page} / {pages}</span>
            <button className={btnSecondary} disabled={page >= pages} onClick={() => load(page + 1)}>Next</button>
          </span>
        </div>
      </Card>
    </div>
  );
}
