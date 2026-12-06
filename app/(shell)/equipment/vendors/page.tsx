"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatDateShort } from "@/lib/dates";

interface Vendor {
  id: string; name: string; contact_person: string | null; phone: string | null;
  email: string | null; address: string | null; notes: string | null; equipment_count: number; is_active: number;
}
interface Account {
  monthLabel: string; grossRent: number; deductionsPending: number; deductionsApplied: number;
  priorAdvances: number; payable: number; paid: number; balance: number;
  equipment: { equipmentId: string; equipmentCode: string | null; registrationNo: string | null; baseAmount: number }[];
  appliedThisMonth: { deductionId: string; reason: string | null; reference: string | null; amount: number }[];
  priorAdvancesDetail: { id: string; advanceDate: string; amount: number; reference: string | null }[];
  payments: { id: string; paymentDate: string; amount: number; paymentMethodLabel: string | null; reference: string | null }[];
}
interface Deduction {
  id: string; equipment_code: string | null; registration_no: string | null; deduction_date: string;
  amount: number; applied_amount: number; remaining_amount: number; reason: string | null;
  reference: string | null; status: string; cancel_reason: string | null;
}
interface Advance { id: string; advance_date: string; amount: number; reason: string | null; reference: string | null; applied_in_month: string | null }
interface Equipment { id: string; equipment_code: string; registration_no: string | null }
interface Option { id: string; label?: string; name?: string }

const sar = (n: number | null | undefined) => n === null || n === undefined ? "—" : `SAR ${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const statusBadge = (s: string) => {
  const cls = s === "APPLIED" ? "bg-teal-50 text-teal-800" : s === "CANCELLED" ? "bg-slate-100 text-slate-600" : s === "PARTIALLY_APPLIED" ? "bg-amber-50 text-amber-800" : "bg-sky-50 text-sky-800";
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${cls}`}>{s.replace(/_/g, " ")}</span>;
};

export default function VendorsPage() {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [companies, setCompanies] = useState<Option[]>([]);
  const [role, setRole] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<{ vendor: Vendor; account: Account; deductions: Deduction[]; advances: Advance[]; equipment: Equipment[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [month, setMonth] = useState("2026-12");
  const [form, setForm] = useState({ companyId: "", name: "", contactPerson: "", phone: "", email: "", address: "", notes: "" });
  const [dedForm, setDedForm] = useState({ equipmentId: "", date: new Date().toISOString().slice(0, 10), amount: "", reason: "", reference: "" });
  const [advForm, setAdvForm] = useState({ date: new Date().toISOString().slice(0, 10), amount: "", reason: "", reference: "" });
  const [payForm, setPayForm] = useState({ date: new Date().toISOString().slice(0, 10), amount: "", paymentMethodId: "", reference: "", notes: "" });
  const [payMethods, setPayMethods] = useState<Option[]>([]);
  const [applyDraft, setApplyDraft] = useState<Record<string, string>>({});

  const canFinance = role === "FINANCE" || role === "CHIEF_ADMIN";

  const load = () => {
    setLoading(true);
    fetch("/api/equipment/vendors").then((r) => r.json()).then((d) => setVendors(d.vendors || [])).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {});
    fetch("/api/companies").then((r) => r.json()).then((d) => {
      setCompanies(d.companies || []);
      if (d.companies?.[0]) setForm((f) => ({ ...f, companyId: d.companies[0].id }));
    }).catch(() => {});
    fetch("/api/master-data?type=PAYMENT_METHOD").then((r) => r.json()).then((d) => setPayMethods(d.values || [])).catch(() => {});
  }, []);

  const openDetail = (id: string) => {
    setSelectedId(id);
    setDetailLoading(true);
    fetch(`/api/equipment/vendors/${id}?month=${month}`).then((r) => r.json()).then((d) => {
      if (!d.vendor) { setDetail(null); return; }
      setDetail(d);
    }).catch(() => {}).finally(() => setDetailLoading(false));
  };
  useEffect(() => { if (selectedId) openDetail(selectedId); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [month]);

  const submitVendor = async () => {
    setError(""); setNotice("");
    if (!form.companyId) { setError("Choose a company."); return; }
    if (!form.name.trim()) { setError("Enter the vendor name."); return; }
    const res = await fetch("/api/equipment/vendors", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not save."); return; }
    setNotice(`Registered vendor ${form.name}.`);
    setForm((f) => ({ ...f, name: "", contactPerson: "", phone: "", email: "", address: "", notes: "" }));
    load();
  };

  const submitDeduction = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    if (!(Number(dedForm.amount) > 0)) { setError("Enter a deduction amount more than 0."); return; }
    const res = await fetch(`/api/equipment/vendors/${detail.vendor.id}/deductions`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ equipmentId: dedForm.equipmentId || undefined, date: dedForm.date, amount: Number(dedForm.amount), reason: dedForm.reason, reference: dedForm.reference }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not record the deduction."); return; }
    setNotice("Repair deduction recorded (RECORDED). Confirm it to PENDING, then apply it to a rent month.");
    setDedForm((f) => ({ ...f, amount: "", reason: "", reference: "" }));
    openDetail(detail.vendor.id);
  };

  const setDeductionStatus = async (dedId: string, status: string) => {
    if (!detail) return;
    setError(""); setNotice("");
    let body: Record<string, unknown> = { status };
    if (status === "CANCELLED") {
      const reason = window.prompt("Cancel reason (required, kept in the audit trail):");
      if (!reason) return;
      body = { status, cancelReason: reason };
    }
    const res = await fetch(`/api/equipment/vendors/${detail.vendor.id}/deductions/${dedId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not change the status."); return; }
    setNotice(`Deduction → ${status.replace(/_/g, " ")}.`);
    openDetail(detail.vendor.id);
  };

  const applyDeduction = async (dedId: string) => {
    if (!detail) return;
    setError(""); setNotice("");
    const amount = Number(applyDraft[dedId] || 0);
    if (!(amount > 0)) { setError("Enter an amount to apply."); return; }
    const res = await fetch(`/api/equipment/vendors/${detail.vendor.id}/deductions/${dedId}/apply`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ month, amount }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not apply the deduction."); return; }
    setNotice(`Applied ${sar(amount)} to ${month}. Deduction is now ${d.deduction?.status?.replace(/_/g, " ")}.`);
    setApplyDraft((a) => ({ ...a, [dedId]: "" }));
    openDetail(detail.vendor.id);
  };

  const submitAdvance = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    if (!(Number(advForm.amount) > 0)) { setError("Enter an advance amount more than 0."); return; }
    const res = await fetch(`/api/equipment/vendors/${detail.vendor.id}/advances`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: advForm.date, amount: Number(advForm.amount), reason: advForm.reason, reference: advForm.reference }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not record the advance."); return; }
    setNotice("Vendor advance recorded. It counts as a prior advance for rent months after its date, until it is applied.");
    setAdvForm((f) => ({ ...f, amount: "", reason: "", reference: "" }));
    openDetail(detail.vendor.id);
  };

  const submitPayment = async () => {
    if (!detail) return;
    setError(""); setNotice("");
    if (!(Number(payForm.amount) > 0)) { setError("Enter a payment amount more than 0."); return; }
    if (!payForm.paymentMethodId) { setError("Choose a payment method."); return; }
    const res = await fetch(`/api/equipment/vendors/${detail.vendor.id}/payments`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ month, date: payForm.date, amount: Number(payForm.amount), paymentMethodId: payForm.paymentMethodId, reference: payForm.reference, notes: payForm.notes }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || "Could not record the payment."); return; }
    setNotice(`Paid ${sar(Number(payForm.amount))} for ${d.account?.monthLabel || month}. Balance now ${sar(d.account?.balance)}.`);
    setPayForm((f) => ({ ...f, amount: "", reference: "", notes: "" }));
    openDetail(detail.vendor.id);
  };

  const a = detail?.account;

  return (
    <div>
      <PageHeader title="Vendors" subtitle="Vendor directory and vendor accounts (spec §10.3). Payable = Gross rent − Deductions applied − Prior advances; Balance = Payable − Paid.">
        <Link className={btnSecondary} href="/equipment">Register</Link>
        <Link className={btnSecondary} href="/equipment/timesheets">Timesheets</Link>
        <a className={btnSecondary} href={`/api/exports/equipment?format=csv&kind=vendor-account&month=${month}`}>Accounts CSV</a>
        <a className={btnSecondary} href={`/api/exports/equipment?format=xlsx&kind=vendor-account&month=${month}`}>Accounts Excel</a>
        <a className={btnSecondary} href={`/api/exports/equipment?format=pdf&kind=vendor-account&month=${month}`}>Accounts PDF</a>
      </PageHeader>

      {error && <Card className="mb-5 border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}</Card>}
      {notice && <Card className="mb-5 border-teal-200 bg-teal-50 p-4 text-sm text-teal-800">{notice}</Card>}

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Register vendor</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div><label className={labelCls}>Company</label>
            <select className={inputCls} value={form.companyId} onChange={(e) => setForm({ ...form, companyId: e.target.value })}>
              {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div><label className={labelCls}>Vendor name</label><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
          <div><label className={labelCls}>Contact person</label><input className={inputCls} value={form.contactPerson} onChange={(e) => setForm({ ...form, contactPerson: e.target.value })} /></div>
          <div><label className={labelCls}>Phone</label><input className={inputCls} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
          <div><label className={labelCls}>Email</label><input className={inputCls} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
          <div><label className={labelCls}>Address</label><input className={inputCls} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} /></div>
        </div>
        <button className={`${btnPrimary} mt-3`} onClick={submitVendor}>Register vendor</button>
      </Card>

      <Card className="mb-5 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">Vendors</h2>
        {loading ? <p className="text-sm text-slate-500">Loading…</p> : vendors.length === 0 ? <p className="text-sm text-slate-500">No vendors registered yet.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                <th className="py-2 pr-3">Vendor</th><th className="py-2 pr-3">Contact</th><th className="py-2 pr-3">Equipment</th><th className="py-2"></th>
              </tr></thead>
              <tbody>
                {vendors.map((v) => (
                  <tr key={v.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3 font-medium">{v.name}<br /><span className="text-xs font-normal text-slate-500">{v.address || ""}</span></td>
                    <td className="py-2 pr-3">{v.contact_person || "—"}<br /><span className="text-xs text-slate-500">{v.phone || ""} {v.email || ""}</span></td>
                    <td className="py-2 pr-3">{v.equipment_count}</td>
                    <td className="py-2 text-right"><button className={btnSecondary} onClick={() => openDetail(v.id)}>Open account</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {detail && a && (
        <div>
          <Card className="mb-5 p-4">
            <div className="mb-3 flex flex-wrap items-center gap-3">
              <h2 className="text-sm font-semibold text-slate-900">{detail.vendor.name} — account for {a.monthLabel}</h2>
              <div><label className={labelCls}>Month</label><input type="month" className={inputCls} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
            </div>
            <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Card className="p-4"><p className="text-xs text-slate-500">Gross rent</p><p className="text-2xl font-bold text-slate-900">{sar(a.grossRent)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Deductions pending</p><p className="text-2xl font-bold text-slate-900">{sar(a.deductionsPending)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Deductions applied</p><p className="text-2xl font-bold text-slate-900">{sar(a.deductionsApplied)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Prior advances</p><p className="text-2xl font-bold text-slate-900">{sar(a.priorAdvances)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Payable</p><p className="text-2xl font-bold text-slate-900">{sar(a.payable)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Paid</p><p className="text-2xl font-bold text-slate-900">{sar(a.paid)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Balance</p><p className="text-2xl font-bold text-slate-900">{sar(a.balance)}</p></Card>
              <Card className="p-4"><p className="text-xs text-slate-500">Formula</p><p className="text-sm font-medium text-slate-900">{sar(a.grossRent)} − {sar(a.deductionsApplied)} − {sar(a.priorAdvances)} = {sar(a.payable)}</p></Card>
            </div>
            <p className="text-xs text-slate-500">Gross rent is the non-VAT rent of this vendor’s rented equipment for {a.monthLabel} (from attendance + rates). Deductions pending are repair deductions not yet applied. Prior advances are advances paid on or before the month-end that have not been applied to an earlier month.</p>
            {a.equipment.length > 0 && (
              <table className="mt-3 w-full text-sm">
                <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-1 pr-3">Equipment</th><th className="py-1">Rent (non-VAT)</th></tr></thead>
                <tbody>{a.equipment.map((e) => (
                  <tr key={e.equipmentId} className="border-t border-slate-100"><td className="py-1 pr-3">{e.equipmentCode} ({e.registrationNo || "—"})</td><td className="py-1">{sar(e.baseAmount)}</td></tr>
                ))}</tbody>
              </table>
            )}
          </Card>

          {canFinance && (
            <>
              <Card className="mb-5 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-900">Repair / vendor deductions (Finance)</h3>
                <div className="mb-3 grid gap-3 md:grid-cols-5">
                  <div><label className={labelCls}>Equipment</label>
                    <select className={inputCls} value={dedForm.equipmentId} onChange={(e) => setDedForm({ ...dedForm, equipmentId: e.target.value })}>
                      <option value="">Vendor level</option>
                      {detail.equipment.map((e) => <option key={e.id} value={e.id}>{e.equipment_code} ({e.registration_no || "—"})</option>)}
                    </select></div>
                  <div><label className={labelCls}>Date</label><input type="date" className={inputCls} value={dedForm.date} onChange={(e) => setDedForm({ ...dedForm, date: e.target.value })} /></div>
                  <div><label className={labelCls}>Amount (SAR)</label><input type="number" min="0" className={inputCls} value={dedForm.amount} onChange={(e) => setDedForm({ ...dedForm, amount: e.target.value })} /></div>
                  <div><label className={labelCls}>Reason</label><input className={inputCls} value={dedForm.reason} onChange={(e) => setDedForm({ ...dedForm, reason: e.target.value })} /></div>
                  <div><label className={labelCls}>Reference</label><input className={inputCls} value={dedForm.reference} onChange={(e) => setDedForm({ ...dedForm, reference: e.target.value })} /></div>
                </div>
                <button className={btnPrimary} onClick={submitDeduction}>Record deduction</button>
                {detail.deductions.length === 0 ? <p className="mt-3 text-sm text-slate-500">No deductions yet.</p> : (
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500">
                      <th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Equipment</th><th className="py-2 pr-3">Amount</th>
                      <th className="py-2 pr-3">Applied</th><th className="py-2 pr-3">Remaining</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Reason</th><th className="py-2">Apply to {a.monthLabel}</th>
                    </tr></thead>
                    <tbody>
                      {detail.deductions.map((d) => (
                        <tr key={d.id} className="border-t border-slate-100">
                          <td className="py-2 pr-3">{formatDateShort(d.deduction_date)}</td>
                          <td className="py-2 pr-3">{d.equipment_code || "—"}</td>
                          <td className="py-2 pr-3">{sar(d.amount)}</td>
                          <td className="py-2 pr-3">{sar(d.applied_amount)}</td>
                          <td className="py-2 pr-3">{sar(d.remaining_amount)}</td>
                          <td className="py-2 pr-3">{statusBadge(d.status)}{d.cancel_reason ? <><br /><span className="text-xs text-slate-500">Cancelled: {d.cancel_reason}</span></> : ""}</td>
                          <td className="py-2 pr-3">{d.reason || "—"}<br /><span className="text-xs text-slate-500">{d.reference || ""}</span></td>
                          <td className="py-2">
                            {(d.status === "PENDING" || d.status === "PARTIALLY_APPLIED") && (
                              <span className="flex items-center gap-2">
                                <input type="number" min="0" className={inputCls} style={{ width: 110 }} value={applyDraft[d.id] || ""} onChange={(e) => setApplyDraft({ ...applyDraft, [d.id]: e.target.value })} placeholder="Amount" />
                                <button className={btnSecondary} onClick={async () => await applyDeduction(d.id)}>Apply</button>
                              </span>
                            )}
                            {d.status === "RECORDED" && <button className={btnSecondary} onClick={async () => await setDeductionStatus(d.id, "PENDING")}>Confirm pending</button>}
                            {(d.status === "RECORDED" || d.status === "PENDING" || d.status === "PARTIALLY_APPLIED") && (
                              <button className={`${btnSecondary} ml-2`} onClick={async () => await setDeductionStatus(d.id, "CANCELLED")}>Cancel</button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                <p className="mt-2 text-xs text-slate-500">Lifecycle: Recorded → Pending → Partially Applied → Applied / Settled, or Cancelled (with reason + audit). The deduction stays traceable to the original repair record.</p>
              </Card>

              <Card className="mb-5 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-900">Vendor advances (Finance)</h3>
                <div className="mb-3 grid gap-3 md:grid-cols-4">
                  <div><label className={labelCls}>Date</label><input type="date" className={inputCls} value={advForm.date} onChange={(e) => setAdvForm({ ...advForm, date: e.target.value })} /></div>
                  <div><label className={labelCls}>Amount (SAR)</label><input type="number" min="0" className={inputCls} value={advForm.amount} onChange={(e) => setAdvForm({ ...advForm, amount: e.target.value })} /></div>
                  <div><label className={labelCls}>Reason</label><input className={inputCls} value={advForm.reason} onChange={(e) => setAdvForm({ ...advForm, reason: e.target.value })} /></div>
                  <div><label className={labelCls}>Reference</label><input className={inputCls} value={advForm.reference} onChange={(e) => setAdvForm({ ...advForm, reference: e.target.value })} /></div>
                </div>
                <button className={btnPrimary} onClick={submitAdvance}>Record advance</button>
                {detail.advances.length === 0 ? <p className="mt-3 text-sm text-slate-500">No advances yet.</p> : (
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Reason</th><th className="py-2 pr-3">Reference</th><th className="py-2">Applied to</th></tr></thead>
                    <tbody>{detail.advances.map((adv) => (
                      <tr key={adv.id} className="border-t border-slate-100">
                        <td className="py-2 pr-3">{formatDateShort(adv.advance_date)}</td>
                        <td className="py-2 pr-3">{sar(adv.amount)}</td>
                        <td className="py-2 pr-3">{adv.reason || "—"}</td>
                        <td className="py-2 pr-3">{adv.reference || "—"}</td>
                        <td className="py-2">{adv.applied_in_month || "Outstanding"}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
              </Card>

              <Card className="mb-5 p-4">
                <h3 className="mb-3 text-sm font-semibold text-slate-900">Pay vendor for {a.monthLabel} (Finance)</h3>
                <p className="mb-3 text-sm text-slate-600">Payable {sar(a.payable)} · Paid {sar(a.paid)} · Remaining {sar(a.balance)}. A payment above the remaining balance is blocked.</p>
                <div className="mb-3 grid gap-3 md:grid-cols-5">
                  <div><label className={labelCls}>Payment date</label><input type="date" className={inputCls} value={payForm.date} onChange={(e) => setPayForm({ ...payForm, date: e.target.value })} /></div>
                  <div><label className={labelCls}>Amount (SAR)</label><input type="number" min="0" className={inputCls} value={payForm.amount} onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })} /></div>
                  <div><label className={labelCls}>Payment method</label>
                    <select className={inputCls} value={payForm.paymentMethodId} onChange={(e) => setPayForm({ ...payForm, paymentMethodId: e.target.value })}>
                      <option value="">Choose…</option>
                      {payMethods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select></div>
                  <div><label className={labelCls}>Reference</label><input className={inputCls} value={payForm.reference} onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })} /></div>
                  <div><label className={labelCls}>Notes</label><input className={inputCls} value={payForm.notes} onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })} /></div>
                </div>
                <button className={btnPrimary} onClick={submitPayment}>Record payment</button>
                {a.payments.length > 0 && (
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-xs uppercase tracking-wide text-slate-500"><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">Amount</th><th className="py-2 pr-3">Method</th><th className="py-2">Reference</th></tr></thead>
                    <tbody>{a.payments.map((p) => (
                      <tr key={p.id} className="border-t border-slate-100">
                        <td className="py-2 pr-3">{formatDateShort(p.paymentDate)}</td>
                        <td className="py-2 pr-3">{sar(p.amount)}</td>
                        <td className="py-2 pr-3">{p.paymentMethodLabel || "—"}</td>
                        <td className="py-2">{p.reference || "—"}</td>
                      </tr>
                    ))}</tbody>
                  </table>
                )}
              </Card>
            </>
          )}
        </div>
      )}
      {detailLoading && <p className="text-sm text-slate-500">Loading…</p>}
    </div>
  );
}
