"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary } from "@/components/ui";
import { formatRiyadh } from "@/lib/dates";

interface Approval { id: string; record_type: string; record_id: string; field: string | null; old_value: string | null; new_value: string | null; reason: string; requested_by_name: string; status: string; created_at: string; decision_reason: string | null }

export default function ApprovalsPage() {
  const [status, setStatus] = useState("PENDING");
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [role, setRole] = useState("");
  const [reason, setReason] = useState("");

  const load = () => fetch(`/api/approvals?status=${status}`).then((r) => r.json()).then((d) => setApprovals(d.approvals || [])).catch(() => {});
  useEffect(() => { load(); }, [status]);
  useEffect(() => { fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {}); }, []);

  async function decide(id: string, decision: "APPROVE" | "REJECT") {
    const res = await fetch(`/api/approvals/${id}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, decisionReason: reason || undefined }) });
    if (res.ok) { setReason(""); load(); }
  }

  return (
    <div>
      <PageHeader title="Approvals" subtitle="Requests appear here the moment someone proposes a controlled change. Until Chief Admin approves, the original value stays active (spec §17).">
      <a className={btnSecondary} href={`/api/exports/approvals?format=csv${status === "ALL" ? "" : `&status=${status}`}`}>CSV</a>
      <a className={btnSecondary} href={`/api/exports/approvals?format=xlsx${status === "ALL" ? "" : `&status=${status}`}`}>Excel</a>
      <a className={btnSecondary} href={`/api/exports/approvals?format=pdf${status === "ALL" ? "" : `&status=${status}`}`}>PDF</a>
      </PageHeader>
      <div className="mb-4 flex gap-2">
        {["PENDING", "APPROVED", "REJECTED", "ALL"].map((s) => (
          <button key={s} onClick={() => setStatus(s)} className={`rounded-full px-3 py-1.5 text-sm ${status === s ? "bg-teal-700 text-white" : "border border-slate-300 bg-white text-slate-600"}`}>
            {s === "ALL" ? "All" : s.charAt(0) + s.slice(1).toLowerCase()}
          </button>
        ))}
      </div>
      {approvals.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">Nothing waiting for a decision — requests appear here the moment someone proposes a controlled change.</Card>
      ) : (
        <div className="space-y-4">
          {approvals.map((a) => (
            <Card key={a.id} className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold text-slate-900">{a.record_type} change requested</h2>
                <span className={`rounded-full px-2 py-0.5 text-xs ${a.status === "PENDING" ? "bg-amber-50 text-amber-700" : a.status === "APPROVED" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>{a.status}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600">Reason: {a.reason}</p>
              <p className="text-xs text-slate-400">Requested by {a.requested_by_name} · {formatRiyadh(a.created_at)}{a.field ? ` · Field: ${a.field}` : ""}</p>
              {(a.old_value || a.new_value) && (
                <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                  {a.old_value && <pre className="overflow-x-auto rounded bg-slate-50 p-2 text-xs text-slate-600">Old: {a.old_value}</pre>}
                  {a.new_value && <pre className="overflow-x-auto rounded bg-slate-50 p-2 text-xs text-slate-600">New: {a.new_value}</pre>}
                </div>
              )}
              {a.status === "PENDING" && role === "CHIEF_ADMIN" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <input className="min-w-64 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Decision reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
                  <button className={btnPrimary} onClick={async () => await decide(a.id, "APPROVE")}>Approve</button>
                  <button className={btnSecondary} onClick={async () => await decide(a.id, "REJECT")}>Reject</button>
                </div>
              )}
              {a.decision_reason && <p className="mt-2 text-xs text-slate-400">Decision reason: {a.decision_reason}</p>}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
