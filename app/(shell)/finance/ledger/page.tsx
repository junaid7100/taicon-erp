"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface MoneyEvent {
  id: string; source: string; date: string; companyName: string | null; projectName: string | null;
  direction: "IN" | "OUT"; category: string; isGAndA: boolean; isInternal: boolean; isInventoryPurchase: boolean;
  party: string | null; equipmentCode: string | null; structureReference: string | null;
  paymentMethodLabel: string | null; reference: string | null; description: string | null;
  amount: number; enteredByName: string | null;
}
interface Option { id: string; name: string }

const sar = (n: number) => `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function LedgerPage() {
  const [events, setEvents] = useState<MoneyEvent[]>([]);
  const [summary, setSummary] = useState({ moneyIn: 0, moneyOut: 0, net: 0, count: 0, moneyInCount: 0, moneyOutCount: 0, internalOut: 0, cashOut: 0 });
  const [options, setOptions] = useState<{ companies: Option[]; projects: Option[]; categories: Option[]; parties: Option[]; equipment: Option[]; structures: Option[]; paymentMethods: Option[]; enteredBy: Option[] }>({
    companies: [], projects: [], categories: [], parties: [], equipment: [], structures: [], paymentMethods: [], enteredBy: [],
  });
  const [companies, setCompanies] = useState<Option[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<Option[]>([]);
  const [equipmentList, setEquipmentList] = useState<Option[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [direction, setDirection] = useState("");
  const [category, setCategory] = useState("");
  const [party, setParty] = useState("");
  const [equipmentId, setEquipmentId] = useState("");
  const [structureId, setStructureId] = useState("");
  const [paymentMethodId, setPaymentMethodId] = useState("");
  const [enteredById, setEnteredById] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState({ companyId: "", projectId: "", direction: "IN" as "IN" | "OUT", category: "", amount: "", date: new Date().toISOString().slice(0, 10), party: "", reference: "", paymentMethodId: "", notes: "" });
  const [rental, setRental] = useState({ equipmentId: "", from: new Date().toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), amount: "", renter: "", reference: "", paymentMethodId: "", notes: "" });

  const load = () => {
    setLoading(true);
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    if (direction) q.set("direction", direction);
    if (category) q.set("category", category);
    if (party) q.set("party", party);
    if (equipmentId) q.set("equipmentId", equipmentId);
    if (structureId) q.set("structureId", structureId);
    if (paymentMethodId) q.set("paymentMethodId", paymentMethodId);
    if (enteredById) q.set("enteredById", enteredById);
    fetch(`/api/finance/ledger?${q}`).then((r) => r.json()).then((d) => {
      setEvents(d.events || []);
      setSummary(d.summary || { moneyIn: 0, moneyOut: 0, net: 0, count: 0, moneyInCount: 0, moneyOutCount: 0, internalOut: 0, cashOut: 0 });
      setOptions(d.options || { companies: [], projects: [], categories: [], parties: [], equipment: [], structures: [], paymentMethods: [], enteredBy: [] });
    }).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [from, to, companyId, projectId, direction, category, party, equipmentId, structureId, paymentMethodId, enteredById]);
  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) { setManual((f) => ({ ...f, companyId: d.companies[0].id })); }
    }).catch(() => {});
    fetch("/api/master-data?type=PAYMENT_METHOD").then((r) => r.json()).then((d) => setPaymentMethods((d.values || []).map((v: { id: string; label: string }) => ({ id: v.id, name: v.label })))).catch(() => {});
    fetch("/api/finance/ledger/external-rental").then((r) => r.json()).then((d) => setEquipmentList((d.equipment || []).map((e: { id: string; equipment_code: string }) => ({ id: e.id, name: e.equipment_code })))).catch(() => {});
  }, []);

  const exportHref = (format: string) => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    if (companyId) q.set("companyId", companyId);
    if (projectId) q.set("projectId", projectId);
    if (direction) q.set("direction", direction);
    if (category) q.set("category", category);
    if (party) q.set("party", party);
    if (equipmentId) q.set("equipmentId", equipmentId);
    if (structureId) q.set("structureId", structureId);
    if (paymentMethodId) q.set("paymentMethodId", paymentMethodId);
    if (enteredById) q.set("enteredById", enteredById);
    return `/api/exports/ledger?format=${format}&kind=ledger&${q}`;
  };

  const submitManual = async () => {
    setError(""); setNotice("");
    if (!manual.companyId) { setError("Choose a company for the manual entry."); return; }
    if (!manual.category.trim()) { setError("Enter a category for the manual entry."); return; }
    if (!manual.amount || Number(manual.amount) <= 0) { setError("Enter an amount more than 0."); return; }
    const res = await fetch("/api/finance/ledger/manual-entries", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...manual, amount: Number(manual.amount), entryDate: manual.date, projectId: manual.projectId || undefined }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save the manual entry."); return; }
    setNotice(`Manual money-${manual.direction === "IN" ? "in" : "out"} of ${sar(Number(manual.amount))} (${manual.category}) recorded.`);
    setManual({ ...manual, category: "", amount: "", party: "", reference: "", notes: "" });
    load();
  };

  const submitRental = async () => {
    setError(""); setNotice("");
    if (!rental.equipmentId) { setError("Choose the equipment for the external rental income."); return; }
    if (!rental.amount || Number(rental.amount) <= 0) { setError("Enter an amount more than 0."); return; }
    const res = await fetch("/api/finance/ledger/external-rental", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId: rental.equipmentId, rentalFrom: rental.from, rentalTo: rental.to, amount: Number(rental.amount), renter: rental.renter, reference: rental.reference, paymentMethodId: rental.paymentMethodId || undefined, notes: rental.notes }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save the external rental income."); return; }
    setNotice(`External rental income of ${sar(Number(rental.amount))} recorded as money in. The asset is now marked externally rented, so its covered days count as utilised, not idle.`);
    setRental({ ...rental, amount: "", renter: "", reference: "", notes: "" });
    load();
  };

  return (
    <div>
      <PageHeader title="Money in / out" subtitle="Management money-in/money-out statement (spec §8) — not a full double-entry general ledger. Every event is read once from the module that owns it; there is no second ledger table.">
        <Link className={btnSecondary} href="/reports/project-pnl">Project P&L</Link>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <div className="mb-5 flex flex-wrap gap-2">
        <span className="flex gap-2">
          <a className={btnSecondary} href={exportHref("csv")}>Export CSV</a>
          <a className={btnSecondary} href={exportHref("xlsx")}>Export Excel</a>
          <a className={btnSecondary} href={exportHref("pdf")}>Export PDF</a>
        </span>
      </div>

      <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-slate-500">Money in</p><p className="text-2xl font-bold text-teal-700">{sar(summary.moneyIn)}</p><p className="text-xs text-slate-500">{summary.moneyInCount} events</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Money out</p><p className="text-2xl font-bold text-red-700">{sar(summary.moneyOut)}</p><p className="text-xs text-slate-500">{summary.moneyOutCount} events · cash {sar(summary.cashOut)} · internal {sar(summary.internalOut)}</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Net</p><p className={`text-2xl font-bold ${summary.net >= 0 ? "text-teal-700" : "text-red-700"}`}>{summary.net >= 0 ? "+" : "−"}{sar(Math.abs(summary.net))}</p><p className="text-xs text-slate-500">{summary.count} events in total</p></Card>
        <Card className="p-4"><p className="text-xs text-slate-500">Internal (non-cash)</p><p className="text-2xl font-bold text-slate-900">{sar(summary.internalOut)}</p><p className="text-xs text-slate-500">Company-owned idle expense — a management cost, not cash out</p></Card>
      </div>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Filters</h2>
        <div className="grid gap-3 md:grid-cols-4">
          <div><label className={labelCls}>From</label><input type="date" className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
          <div><label className={labelCls}>To</label><input type="date" className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></div>
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={companyId} onChange={(e) => setCompanyId(e.target.value)}>
              <option value="">All companies</option>
              {options.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project</label>
            <select className={inputCls} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">All projects</option>
              <option value="COMPANY_LEVEL">Company level (no project)</option>
              {options.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Direction</label>
            <select className={inputCls} value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="">Money in + out</option>
              <option value="IN">Money in</option>
              <option value="OUT">Money out</option>
            </select>
          </div>
          <div>
            <label className={labelCls}>Category</label>
            <input className={inputCls} value={category} placeholder="e.g. Diesel" onChange={(e) => setCategory(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Party</label>
            <input className={inputCls} value={party} placeholder="e.g. Hail Workshop" onChange={(e) => setParty(e.target.value)} />
          </div>
          <div>
            <label className={labelCls}>Equipment</label>
            <select className={inputCls} value={equipmentId} onChange={(e) => setEquipmentId(e.target.value)}>
              <option value="">All equipment</option>
              {options.equipment.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Structure</label>
            <select className={inputCls} value={structureId} onChange={(e) => setStructureId(e.target.value)}>
              <option value="">All structures</option>
              {options.structures.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Payment method</label>
            <select className={inputCls} value={paymentMethodId} onChange={(e) => setPaymentMethodId(e.target.value)}>
              <option value="">All methods</option>
              {options.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Entered by</label>
            <select className={inputCls} value={enteredById} onChange={(e) => setEnteredById(e.target.value)}>
              <option value="">Everyone</option>
              {options.enteredBy.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
          </div>
          <div className="flex items-end"><button className={btnSecondary} onClick={() => { setFrom(""); setTo(""); setCompanyId(""); setProjectId(""); setDirection(""); setCategory(""); setParty(""); setEquipmentId(""); setStructureId(""); setPaymentMethodId(""); setEnteredById(""); }}>Clear filters</button></div>
        </div>
      </Card>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Record a manual money-in / money-out entry</h2>
        <p className="mb-3 text-xs text-slate-500">For other approved project income, or a cost that comes from no other module. Clearly marked as manual in the statement, audited, and never edited afterwards — a wrong entry is corrected with a reversing entry.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Company</label>
            <select className={inputCls} value={manual.companyId} onChange={(e) => setManual({ ...manual, companyId: e.target.value })}>
              <option value="">Choose company…</option>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Project (optional)</label>
            <select className={inputCls} value={manual.projectId} onChange={(e) => setManual({ ...manual, projectId: e.target.value })}>
              <option value="">Company level (no project)</option>
              {options.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label className={labelCls}>Direction</label>
            <div className="flex gap-2">
              <button type="button" className={manual.direction === "IN" ? btnPrimary : btnSecondary} onClick={() => setManual({ ...manual, direction: "IN" })}>Money in</button>
              <button type="button" className={manual.direction === "OUT" ? btnPrimary : btnSecondary} onClick={() => setManual({ ...manual, direction: "OUT" })}>Money out</button>
            </div>
          </div>
          <div><label className={labelCls}>Category</label><input className={inputCls} value={manual.category} placeholder="e.g. Other approved project income" onChange={(e) => setManual({ ...manual, category: e.target.value })} /></div>
          <div><label className={labelCls}>Amount (SAR)</label><input type="number" min="0" step="0.01" className={inputCls} value={manual.amount} onChange={(e) => setManual({ ...manual, amount: e.target.value })} /></div>
          <div><label className={labelCls}>Date</label><input type="date" className={inputCls} value={manual.date} onChange={(e) => setManual({ ...manual, date: e.target.value })} /></div>
          <div><label className={labelCls}>Party</label><input className={inputCls} value={manual.party} onChange={(e) => setManual({ ...manual, party: e.target.value })} /></div>
          <div><label className={labelCls}>Reference</label><input className={inputCls} value={manual.reference} onChange={(e) => setManual({ ...manual, reference: e.target.value })} /></div>
          <div>
            <label className={labelCls}>Payment method (optional)</label>
            <select className={inputCls} value={manual.paymentMethodId} onChange={(e) => setManual({ ...manual, paymentMethodId: e.target.value })}>
              <option value="">No method</option>
              {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div className="md:col-span-2"><label className={labelCls}>Notes</label><input className={inputCls} value={manual.notes} onChange={(e) => setManual({ ...manual, notes: e.target.value })} /></div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submitManual}>Record manual entry</button>
      </Card>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Record external rental income</h2>
        <p className="mb-3 text-xs text-slate-500">Income for renting a company asset out externally (spec §11). The asset is marked externally rented, so the days this period covers count as utilised, not idle.</p>
        <div className="grid gap-3 md:grid-cols-3">
          <div>
            <label className={labelCls}>Equipment</label>
            <select className={inputCls} value={rental.equipmentId} onChange={(e) => setRental({ ...rental, equipmentId: e.target.value })}>
              <option value="">Choose equipment…</option>
              {equipmentList.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div><label className={labelCls}>Rented from</label><input type="date" className={inputCls} value={rental.from} onChange={(e) => setRental({ ...rental, from: e.target.value })} /></div>
          <div><label className={labelCls}>Rented to</label><input type="date" className={inputCls} value={rental.to} onChange={(e) => setRental({ ...rental, to: e.target.value })} /></div>
          <div><label className={labelCls}>Amount (SAR)</label><input type="number" min="0" step="0.01" className={inputCls} value={rental.amount} onChange={(e) => setRental({ ...rental, amount: e.target.value })} /></div>
          <div><label className={labelCls}>Renter (party)</label><input className={inputCls} value={rental.renter} onChange={(e) => setRental({ ...rental, renter: e.target.value })} /></div>
          <div><label className={labelCls}>Reference</label><input className={inputCls} value={rental.reference} onChange={(e) => setRental({ ...rental, reference: e.target.value })} /></div>
          <div>
            <label className={labelCls}>Payment method (optional)</label>
            <select className={inputCls} value={rental.paymentMethodId} onChange={(e) => setRental({ ...rental, paymentMethodId: e.target.value })}>
              <option value="">No method</option>
              {paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div className="md:col-span-2"><label className={labelCls}>Notes</label><input className={inputCls} value={rental.notes} onChange={(e) => setRental({ ...rental, notes: e.target.value })} /></div>
        </div>
        <button className={`${btnPrimary} mt-4`} onClick={submitRental}>Record external rental income</button>
      </Card>

      {loading ? (
        <Card className="p-6 text-sm text-slate-500">Loading…</Card>
      ) : events.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No money events match these filters.</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <th className="px-4 py-3">Date</th><th className="px-4 py-3">Direction</th><th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Project</th><th className="px-4 py-3">Party</th><th className="px-4 py-3">Equipment / Structure</th>
                <th className="px-4 py-3">Payment</th><th className="px-4 py-3">Reference</th>
                <th className="px-4 py-3 text-right">Money in</th><th className="px-4 py-3 text-right">Money out</th><th className="px-4 py-3">Entered by</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="border-b border-slate-100">
                  <td className="px-4 py-3">{formatDateShort(e.date)}</td>
                  <td className="px-4 py-3"><span className={e.direction === "IN" ? "font-medium text-teal-700" : "font-medium text-red-700"}>{e.direction === "IN" ? "Money In" : "Money Out"}</span></td>
                  <td className="px-4 py-3">{e.category}{e.isGAndA && <p className="text-xs text-slate-500">Company G&A</p>}{e.isInternal && <p className="text-xs text-slate-500">Internal (non-cash)</p>}{e.source === "ManualEntry" && <p className="text-xs text-slate-500">Manual entry</p>}</td>
                  <td className="px-4 py-3">{e.projectName ?? "Company level"}</td>
                  <td className="px-4 py-3">{e.party || "—"}</td>
                  <td className="px-4 py-3">{e.equipmentCode || e.structureReference || "—"}</td>
                  <td className="px-4 py-3">{e.paymentMethodLabel || "—"}</td>
                  <td className="px-4 py-3">{e.reference || "—"}</td>
                  <td className="px-4 py-3 text-right font-medium text-teal-700">{e.direction === "IN" ? sar(e.amount) : "—"}</td>
                  <td className="px-4 py-3 text-right font-medium text-red-700">{e.direction === "OUT" ? sar(e.amount) : "—"}</td>
                  <td className="px-4 py-3">{e.enteredByName || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
