"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface CompState { componentId: string; componentLabel: string | null; plannedWeight: number; status: string; statusLabel: string; claimedTotal: number }
interface Structure {
  id: string; reference: string; type_label: string | null; location: string | null;
  total_weight: number; status: string; status_label: string; components: CompState[];
}
interface ProgressEntry {
  id: string; structure_id: string; structure_reference: string | null; component_label: string | null;
  progress_date: string; status_label: string; note: string | null; created_by_name: string | null;
}

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusBadge = (s?: string) =>
  s === "COMPLETE" ? "bg-green-100 text-green-800" : s === "PARTIALLY_COMPLETE" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600";
const NEXT: Record<string, { value: string; label: string } | null> = {
  NOT_STARTED: { value: "PARTIALLY_COMPLETE", label: "Mark Partially Complete" },
  PARTIALLY_COMPLETE: { value: "COMPLETE", label: "Mark Complete" },
  COMPLETE: null,
};

export default function ProgressPage() {
  const [structures, setStructures] = useState<Structure[]>([]);
  const [entries, setEntries] = useState<ProgressEntry[]>([]);
  const [totals, setTotals] = useState({ entries: 0, notStarted: 0, partiallyComplete: 0, complete: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ structureId: "", componentId: "", progressDate: new Date().toISOString().slice(0, 10), note: "" });

  const load = () => {
    setLoading(true);
    fetch("/api/structures/progress").then((r) => r.json()).then((d) => {
      setStructures(d.structures || []);
      setEntries(d.progress || []);
      setTotals(d.totals || { entries: 0, notStarted: 0, partiallyComplete: 0, complete: 0 });
      if (d.structures?.[0]) setForm((f) => ({ ...f, structureId: f.structureId || d.structures[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const selected = structures.find((s) => s.id === form.structureId);

  const advance = async (structureId: string, componentId: string | null, next: string, label: string) => {
    setError(""); setNotice("");
    const res = await fetch("/api/structures/progress", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structureId, componentId: componentId || undefined,
        progressDate: new Date().toISOString().slice(0, 10), status: next,
        note: componentId ? undefined : "Advanced from the progress page",
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save progress."); return; }
    setNotice(`${label} recorded. Progress only — no money changed.`);
    load();
  };

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.structureId) { setError("Choose a structure."); return; }
    const res = await fetch("/api/structures/progress", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structureId: form.structureId, componentId: form.componentId || undefined,
        progressDate: form.progressDate, status: "PARTIALLY_COMPLETE", note: form.note || undefined,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save progress."); return; }
    setNotice("Progress entry recorded. Progress only — no money changed.");
    setForm((f) => ({ ...f, componentId: "", note: "" }));
    load();
  };

  if (loading) return <PageHeader title="Progress" subtitle="Loading…" />;

  return (
    <div>
      <PageHeader title="Progress" subtitle="Click a status to advance it. Progress is physical work only — recording progress never creates revenue, and a payment never changes progress.">
        <a className={btnSecondary} href="/api/exports/structures?format=csv&kind=progress">CSV</a>
        <a className={btnSecondary} href="/api/exports/structures?format=xlsx&kind=progress">Excel</a>
        <a className={btnSecondary} href="/api/exports/structures?format=pdf&kind=progress">PDF</a>
      </PageHeader>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><div className="text-xs text-slate-500">Progress entries</div><div className="text-xl font-semibold">{totals.entries}</div></Card>
        <Card><div className="text-xs text-slate-500">Not started</div><div className="text-xl font-semibold">{totals.notStarted}</div></Card>
        <Card><div className="text-xs text-slate-500">Partially complete</div><div className="text-xl font-semibold">{totals.partiallyComplete}</div></Card>
        <Card><div className="text-xs text-slate-500">Complete</div><div className="text-xl font-semibold">{totals.complete}</div></Card>
      </div>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700">{notice}</p>}
      {structures.map((s) => (
        <Card key={s.id} className="mb-4">
          <div className="mb-2 flex flex-wrap items-center gap-3">
            <h2 className="font-semibold">{s.reference}</h2>
            <span className={`rounded px-2 py-0.5 text-xs ${statusBadge(s.status)}`}>{s.status_label}</span>
            <span className="text-sm text-slate-500">{s.type_label} · {s.location ?? "—"} · {s.total_weight} t</span>
            {NEXT[s.status] && (
              <button className={btnPrimary} onClick={async () => await advance(s.id, null, NEXT[s.status]!.value, `${s.reference} → ${NEXT[s.status]!.label.replace("Mark ", "")}`)}>
                {NEXT[s.status]!.label} (whole structure)
              </button>
            )}
          </div>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1">Work component</th><th>Planned weight</th><th>Status</th><th>Claimed</th><th></th></tr></thead>
            <tbody>
              {s.components.map((c) => (
                <tr key={c.componentId} className="border-t border-slate-100">
                  <td className="py-2">{c.componentLabel}</td>
                  <td>{c.plannedWeight} t</td>
                  <td><span className={`rounded px-2 py-0.5 text-xs ${statusBadge(c.status)}`}>{c.statusLabel}</span></td>
                  <td>{sar(c.claimedTotal)}</td>
                  <td className="text-right">
                    {NEXT[c.status] && (
                      <button className={btnSecondary} onClick={async () => await advance(s.id, c.componentId, NEXT[c.status]!.value, `${s.reference} → ${c.componentLabel} ${NEXT[c.status]!.label.replace("Mark ", "")}`)}>
                        {NEXT[c.status]!.label}
                      </button>
                    )}
                    {!NEXT[c.status] && <span className="text-xs text-slate-400">Complete</span>}
                  </td>
                </tr>
              ))}
              {s.components.length === 0 && <tr><td colSpan={5} className="py-2 text-slate-500">No work components linked.</td></tr>}
            </tbody>
          </table>
        </Card>
      ))}
      <Card className="mb-4">
        <h2 className="mb-3 font-semibold">Record a progress entry</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div><label className={labelCls}>Structure</label><select className={inputCls} value={form.structureId} onChange={(e) => setForm({ ...form, structureId: e.target.value, componentId: "" })}>{structures.map((s) => <option key={s.id} value={s.id}>{s.reference}</option>)}</select></div>
          <div><label className={labelCls}>Work component (empty = whole structure)</label><select className={inputCls} value={form.componentId} onChange={(e) => setForm({ ...form, componentId: e.target.value })}><option value="">Whole structure</option>{(selected?.components || []).map((c) => <option key={c.componentId} value={c.componentId}>{c.componentLabel}</option>)}</select></div>
          <div><label className={labelCls}>Date</label><input className={inputCls} type="date" value={form.progressDate} onChange={(e) => setForm({ ...form, progressDate: e.target.value })} /></div>
          <div><label className={labelCls}>Note</label><input className={inputCls} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. Upper erection in progress" /></div>
        </div>
        <p className="mt-2 text-xs text-slate-500">This form records a Partially Complete entry. Use the buttons above to advance a component or structure to its next status.</p>
        <button className={`${btnPrimary} mt-3`} onClick={submit}>Record progress</button>
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">Progress history</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Date</th><th>Structure</th><th>Component</th><th>Status</th><th>Note</th><th>Recorded by</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} className="border-t border-slate-100">
                <td className="py-2">{formatDateShort(e.progress_date)}</td>
                <td>{e.structure_reference}</td>
                <td>{e.component_label ?? "Whole structure"}</td>
                <td><span className={`rounded px-2 py-0.5 text-xs ${statusBadge(e.status_label === "Complete" ? "COMPLETE" : e.status_label === "Partially Complete" ? "PARTIALLY_COMPLETE" : "NOT_STARTED")}`}>{e.status_label}</span></td>
                <td>{e.note ?? "—"}</td>
                <td>{e.created_by_name ?? "—"}</td>
              </tr>
            ))}
            {entries.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-slate-500">No progress entries yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
