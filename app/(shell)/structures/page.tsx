"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { CHART, ChartCard, DonutChart, HBarChart } from "@/components/charts";
import { formatDateShort } from "@/lib/dates";

interface ComponentLink { component_id: string; component_label: string | null; planned_weight: number }
interface Structure {
  id: string; reference: string; type_label: string | null; company_name: string | null;
  project_name: string | null; location: string | null; total_weight: number; is_active: number;
  status?: string; status_label?: string; claimed_total?: number; components?: ComponentLink[];
}
interface Option { id: string; label?: string; name?: string; weight?: number | null }
interface ProgressEntry { id: string; component_label: string | null; progress_date: string; status_label: string; note: string | null }
interface Claim { id: string; component_label: string | null; claim_date: string; amount: number; description: string | null; reference: string | null }

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusBadge = (s?: string) =>
  s === "COMPLETE" ? "bg-green-100 text-green-800" : s === "PARTIALLY_COMPLETE" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600";

export default function StructuresPage() {
  const [structures, setStructures] = useState<Structure[]>([]);
  const [totals, setTotals] = useState({ structures: 0, active: 0, notStarted: 0, partiallyComplete: 0, complete: 0, claimedTotal: 0 });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [types, setTypes] = useState<Option[]>([]);
  const [workComponents, setWorkComponents] = useState<Option[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<Structure | null>(null);
  const [detail, setDetail] = useState<{ progress: ProgressEntry[]; claims: Claim[] } | null>(null);
  const [form, setForm] = useState({ companyId: "", reference: "", typeId: "", location: "", totalWeight: "" });
  const [picked, setPicked] = useState<Record<string, { on: boolean; weight: string }>>({});

  const load = () => {
    setLoading(true);
    fetch("/api/structures").then((r) => r.json()).then((d) => {
      setStructures(d.structures || []);
      setTotals(d.totals || { structures: 0, active: 0, notStarted: 0, partiallyComplete: 0, complete: 0, claimedTotal: 0 });
      setCompanies(d.companies || []);
      setTypes(d.structureTypes || []);
      setWorkComponents(d.workComponents || []);
      if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: f.companyId || d.companies[0].id }));
      if (d.structureTypes?.[0]) setForm((f) => ({ ...f, typeId: f.typeId || d.structureTypes[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const openDetail = (s: Structure) => {
    setSelected(s);
    fetch(`/api/structures/${s.id}`).then((r) => r.json()).then((d) => {
      setSelected(d.structure || s);
      setDetail({ progress: d.progress || [], claims: d.claims || [] });
    }).catch(() => {});
  };

  const toggleComponent = (id: string, weight: number | null) => {
    setPicked((p) => {
      const cur = p[id];
      if (cur?.on) return { ...p, [id]: { on: false, weight: "" } };
      return { ...p, [id]: { on: true, weight: weight !== null && weight !== undefined ? String(weight) : "" } };
    });
  };

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.reference.trim()) { setError("Enter a reference (e.g. Tower 124)."); return; }
    if (!form.typeId) { setError("Choose a type."); return; }
    if (!(Number(form.totalWeight) > 0)) { setError("Enter a total weight of more than 0 tonnes."); return; }
    const components = Object.entries(picked)
      .filter(([, v]) => v.on)
      .map(([componentId, v]) => ({ componentId, plannedWeight: v.weight === "" ? undefined : Number(v.weight) }));
    const res = await fetch("/api/structures", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, totalWeight: Number(form.totalWeight), components }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Structure ${form.reference.trim()} added — ${components.length} work component(s) linked.`);
    setForm((f) => ({ ...f, reference: "", location: "", totalWeight: "" }));
    setPicked({});
    load();
  };

  if (loading) return <PageHeader title="Structures" subtitle="Loading…" />;

  return (
    <div>
      <PageHeader title="Structures" subtitle="One structure belongs to exactly one company / project. Total weight is in tonnes.">
        <a className={btnSecondary} href="/api/exports/structures?format=csv&kind=structures">CSV</a>
        <a className={btnSecondary} href="/api/exports/structures?format=xlsx&kind=structures">Excel</a>
        <a className={btnSecondary} href="/api/exports/structures?format=pdf&kind=structures">PDF</a>
      </PageHeader>
      <div className="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ChartCard title="Structures by status" empty={structures.length === 0}>
          <DonutChart
            centerLabel="structures"
            data={[
              { name: "Complete", value: structures.filter((s) => s.status === "COMPLETE").length, color: CHART.teal },
              { name: "Partially complete", value: structures.filter((s) => s.status === "PARTIALLY_COMPLETE").length, color: CHART.amber },
              { name: "Not started", value: structures.filter((s) => s.status !== "COMPLETE" && s.status !== "PARTIALLY_COMPLETE").length, color: CHART.slate },
            ]}
          />
        </ChartCard>
        <ChartCard title="Claimed per structure" subtitle="Claimed revenue, SAR" empty={structures.filter((s) => (s.claimed_total ?? 0) > 0).length === 0}>
          <HBarChart
            money
            data={structures
              .filter((s) => (s.claimed_total ?? 0) > 0)
              .map((s) => ({ label: s.reference, a: s.claimed_total ?? 0, aLabel: "Claimed" }))}
          />
        </ChartCard>
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
        <Card><div className="text-xs text-slate-500">Structures</div><div className="text-xl font-semibold">{totals.structures}</div></Card>
        <Card><div className="text-xs text-slate-500">Active</div><div className="text-xl font-semibold">{totals.active}</div></Card>
        <Card><div className="text-xs text-slate-500">Not started</div><div className="text-xl font-semibold">{totals.notStarted}</div></Card>
        <Card><div className="text-xs text-slate-500">Partially complete</div><div className="text-xl font-semibold">{totals.partiallyComplete}</div></Card>
        <Card><div className="text-xs text-slate-500">Complete</div><div className="text-xl font-semibold">{totals.complete}</div></Card>
        <Card><div className="text-xs text-slate-500">Claimed (revenue)</div><div className="text-xl font-semibold">{sar(totals.claimedTotal)}</div></Card>
      </div>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700">{notice}</p>}
      <Card className="mb-4">
        <h2 className="mb-3 font-semibold">Add a structure</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Company</label><select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className={labelCls}>Reference</label><input className={inputCls} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="Tower 124" /></div>
          <div><label className={labelCls}>Type</label><select className={inputCls} value={form.typeId} onChange={(e) => setForm({ ...form, typeId: e.target.value })}>{types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select></div>
          <div><label className={labelCls}>Location</label><input className={inputCls} value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Hail" /></div>
          <div><label className={labelCls}>Total weight (tonnes)</label><input className={inputCls} type="number" min="0" step="0.01" value={form.totalWeight} onChange={(e) => setForm({ ...form, totalWeight: e.target.value })} placeholder="32" /></div>
        </div>
        <div className="mt-3">
          <label className={labelCls}>Work components that apply — planned weight each (tonnes)</label>
          <p className="mb-2 text-xs text-slate-500">The phase breakdown is configurable: Chief Admin sets each component&apos;s default weight in Master Data. A weight shown here comes from Master Data — change it to override it for this structure.</p>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            {workComponents.map((w) => (
              <label key={w.id} className="flex items-center gap-2 rounded border border-slate-200 px-2 py-1.5 text-sm">
                <input type="checkbox" checked={!!picked[w.id]?.on} onChange={() => toggleComponent(w.id, w.weight ?? null)} />
                <span className="flex-1">{w.label}{w.weight !== null && w.weight !== undefined ? ` (${w.weight} t)` : ""}</span>
                {picked[w.id]?.on && <input className={`${inputCls} w-20`} type="number" min="0" step="0.01" value={picked[w.id].weight} onChange={(e) => setPicked((p) => ({ ...p, [w.id]: { on: true, weight: e.target.value } }))} placeholder="t" />}
              </label>
            ))}
          </div>
        </div>
        <button className={`${btnPrimary} mt-3`} onClick={submit}>Add structure</button>
      </Card>
      <Card>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Reference</th><th>Type</th><th>Company / Project</th><th>Location</th><th>Total weight</th><th>Status</th><th>Claimed</th><th></th></tr></thead>
          <tbody>
            {structures.map((s) => (
              <tr key={s.id} className="border-t border-slate-100">
                <td className="py-2 font-medium">{s.reference}</td>
                <td>{s.type_label}</td>
                <td>{s.company_name}{s.project_name ? ` / ${s.project_name}` : " — company level"}</td>
                <td>{s.location ?? "—"}</td>
                <td>{s.total_weight} t</td>
                <td><span className={`rounded px-2 py-0.5 text-xs ${statusBadge(s.status)}`}>{s.status_label}</span></td>
                <td>{sar(s.claimed_total)}</td>
                <td><button className={btnSecondary} onClick={() => openDetail(s)}>Open</button></td>
              </tr>
            ))}
            {structures.length === 0 && <tr><td colSpan={8} className="py-4 text-center text-slate-500">No structures yet.</td></tr>}
          </tbody>
        </table>
      </Card>
      {selected && (
        <Card className="mt-4">
          <h2 className="mb-1 font-semibold">{selected.reference} — {selected.status_label}</h2>
          <p className="mb-3 text-sm text-slate-500">{selected.type_label} · {selected.location ?? "—"} · {selected.total_weight} t · Claimed {sar(selected.claimed_total)}</p>
          <h3 className="mb-2 text-sm font-semibold">Work components</h3>
          <table className="mb-4 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1">Component</th><th>Planned weight</th></tr></thead>
            <tbody>
              {(selected.components || []).map((c) => (
                <tr key={c.component_id} className="border-t border-slate-100"><td className="py-1">{c.component_label}</td><td>{c.planned_weight} t</td></tr>
              ))}
            </tbody>
          </table>
          <h3 className="mb-2 text-sm font-semibold">Progress entries</h3>
          <table className="mb-4 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1">Date</th><th>Component</th><th>Status</th><th>Note</th></tr></thead>
            <tbody>
              {(detail?.progress || []).map((p) => (
                <tr key={p.id} className="border-t border-slate-100"><td className="py-1">{formatDateShort(p.progress_date)}</td><td>{p.component_label ?? "Whole structure"}</td><td><span className={`rounded px-2 py-0.5 text-xs ${statusBadge(p.status_label === "Complete" ? "COMPLETE" : p.status_label === "Partially Complete" ? "PARTIALLY_COMPLETE" : "NOT_STARTED")}`}>{p.status_label}</span></td><td>{p.note ?? "—"}</td></tr>
              ))}
              {(detail?.progress || []).length === 0 && <tr><td colSpan={4} className="py-2 text-slate-500">No progress entries yet.</td></tr>}
            </tbody>
          </table>
          <h3 className="mb-2 text-sm font-semibold">Claims received</h3>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1">Date</th><th>Component</th><th>Amount</th><th>Description</th><th>Reference</th></tr></thead>
            <tbody>
              {(detail?.claims || []).map((c) => (
                <tr key={c.id} className="border-t border-slate-100"><td className="py-1">{formatDateShort(c.claim_date)}</td><td>{c.component_label ?? "Whole structure"}</td><td>{sar(c.amount)}</td><td>{c.description ?? "—"}</td><td>{c.reference ?? "—"}</td></tr>
              ))}
              {(detail?.claims || []).length === 0 && <tr><td colSpan={5} className="py-2 text-slate-500">No claims received yet.</td></tr>}
            </tbody>
          </table>
          <p className="mt-3 text-xs text-slate-500">Completed = physical work finished. Claimed = payment actually received. A claim creates project revenue but does not change physical progress.</p>
        </Card>
      )}
    </div>
  );
}
