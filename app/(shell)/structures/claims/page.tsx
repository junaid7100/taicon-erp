"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface CompState { componentId: string; componentLabel: string | null; plannedWeight: number; status: string; statusLabel: string; claimedTotal: number }
interface Structure { id: string; reference: string; status: string; status_label: string; components: CompState[]; claimed_total?: number }
interface Claim {
  id: string; structure_id: string; structure_reference: string | null; component_label: string | null;
  claim_date: string; amount: number; description: string | null; reference: string | null;
}

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusBadge = (s?: string) =>
  s === "COMPLETE" ? "bg-green-100 text-green-800" : s === "PARTIALLY_COMPLETE" ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600";

export default function ClaimsPage() {
  const [claims, setClaims] = useState<Claim[]>([]);
  const [totals, setTotals] = useState({ claims: 0, totalAmount: 0, structuresPaid: 0 });
  const [structures, setStructures] = useState<Structure[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [form, setForm] = useState({ structureId: "", componentId: "", claimDate: new Date().toISOString().slice(0, 10), amount: "", description: "", reference: "" });

  const load = () => {
    setLoading(true);
    fetch("/api/structures/claims").then((r) => r.json()).then((d) => {
      setClaims(d.claims || []);
      setTotals(d.totals || { claims: 0, totalAmount: 0, structuresPaid: 0 });
      setStructures(d.structures || []);
      if (d.structures?.[0]) setForm((f) => ({ ...f, structureId: f.structureId || d.structures[0].id }));
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, []);

  const selected = structures.find((s) => s.id === form.structureId);

  const submit = async () => {
    setError(""); setNotice("");
    if (!form.structureId) { setError("Choose a structure."); return; }
    if (!(Number(form.amount) > 0)) { setError("Enter an amount of more than 0 SAR."); return; }
    const res = await fetch("/api/structures/claims", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        structureId: form.structureId, componentId: form.componentId || undefined,
        claimDate: form.claimDate, amount: Number(form.amount),
        description: form.description || undefined, reference: form.reference || undefined,
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Claim of SAR ${Number(form.amount).toLocaleString("en-US")} recorded as project revenue. Physical progress is unchanged.`);
    setForm((f) => ({ ...f, componentId: "", amount: "", description: "", reference: "" }));
    load();
  };

  if (loading) return <PageHeader title="Claims received" subtitle="Loading…" />;

  return (
    <div>
      <PageHeader title="Claims received" subtitle="Payment actually received for completed work. Payment creates project revenue but does not change physical progress — a structure can be partially complete and still have a payment for a completed portion.">
        <a className={btnSecondary} href="/api/exports/structures?format=csv&kind=claims">CSV</a>
        <a className={btnSecondary} href="/api/exports/structures?format=xlsx&kind=claims">Excel</a>
        <a className={btnSecondary} href="/api/exports/structures?format=pdf&kind=claims">PDF</a>
      </PageHeader>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3">
        <Card><div className="text-xs text-slate-500">Claims received</div><div className="text-xl font-semibold">{totals.claims}</div></Card>
        <Card><div className="text-xs text-slate-500">Total received (revenue)</div><div className="text-xl font-semibold">{sar(totals.totalAmount)}</div></Card>
        <Card><div className="text-xs text-slate-500">Structures paid</div><div className="text-xl font-semibold">{totals.structuresPaid}</div></Card>
      </div>
      {error && <p className="mb-3 text-sm text-red-600">{error}</p>}
      {notice && <p className="mb-3 text-sm text-green-700">{notice}</p>}
      <Card className="mb-4">
        <h2 className="mb-3 font-semibold">Record a claim received (Finance)</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Structure</label><select className={inputCls} value={form.structureId} onChange={(e) => setForm({ ...form, structureId: e.target.value, componentId: "" })}>{structures.map((s) => <option key={s.id} value={s.id}>{s.reference} — {s.status_label}</option>)}</select></div>
          <div><label className={labelCls}>Work component (empty = whole structure)</label><select className={inputCls} value={form.componentId} onChange={(e) => setForm({ ...form, componentId: e.target.value })}><option value="">Whole structure</option>{(selected?.components || []).map((c) => <option key={c.componentId} value={c.componentId}>{c.componentLabel} — {c.statusLabel}</option>)}</select></div>
          <div><label className={labelCls}>Date received</label><input className={inputCls} type="date" value={form.claimDate} onChange={(e) => setForm({ ...form, claimDate: e.target.value })} /></div>
          <div><label className={labelCls}>Amount (SAR)</label><input className={inputCls} type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="25000" /></div>
          <div><label className={labelCls}>Description</label><input className={inputCls} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Payment for the completed base portion" /></div>
          <div><label className={labelCls}>Reference</label><input className={inputCls} value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} placeholder="CLM-2026-12-001" /></div>
        </div>
        {selected && (
          <p className="mt-2 text-xs text-slate-500">
            {selected.reference} is {selected.status_label.toLowerCase()}. Recording this claim does not change that — check the structure&apos;s progress on the Progress page.
          </p>
        )}
        <button className={`${btnPrimary} mt-3`} onClick={submit}>Record claim</button>
      </Card>
      <Card>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2">Date</th><th>Structure</th><th>Work component</th><th>Amount</th><th>Description</th><th>Reference</th></tr></thead>
          <tbody>
            {claims.map((c) => (
              <tr key={c.id} className="border-t border-slate-100">
                <td className="py-2">{formatDateShort(c.claim_date)}</td>
                <td>{c.structure_reference}</td>
                <td>{c.component_label ?? "Whole structure"}</td>
                <td>{sar(c.amount)}</td>
                <td>{c.description ?? "—"}</td>
                <td>{c.reference ?? "—"}</td>
              </tr>
            ))}
            {claims.length === 0 && <tr><td colSpan={6} className="py-4 text-center text-slate-500">No claims received yet.</td></tr>}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
