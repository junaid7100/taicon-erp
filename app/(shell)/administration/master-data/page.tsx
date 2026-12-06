"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";

const TYPES: { key: string; label: string }[] = [
  { key: "OCCUPATION", label: "Occupations" },
  { key: "EQUIPMENT_TYPE", label: "Equipment types" },
  { key: "EQUIPMENT_STATUS", label: "Equipment statuses" },
  { key: "EXPENSE_CATEGORY", label: "Expense categories" },
  { key: "DUTY_TYPE", label: "Duty types" },
  { key: "DOCUMENT_TYPE", label: "Document types" },
  { key: "INVENTORY_CATEGORY", label: "Inventory categories" },
  { key: "STRUCTURE_TYPE", label: "Structure types" },
  { key: "WORK_COMPONENT", label: "Work components" },
  { key: "UNIT", label: "Units" },
  { key: "PAYMENT_METHOD", label: "Payment methods" },
  { key: "DEDUCTION_TYPE", label: "Deduction types" },
  { key: "GA_CATEGORY", label: "G&A categories" },
];

interface Value { id: string; type: string; label: string; is_active: number; weight: number | null; description: string | null }

export default function MasterDataPage() {
  const [type, setType] = useState("OCCUPATION");
  const [values, setValues] = useState<Value[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [role, setRole] = useState("");
  const [newLabel, setNewLabel] = useState("");
  const [editing, setEditing] = useState<Value | null>(null);
  const [editLabel, setEditLabel] = useState("");
  const [editWeight, setEditWeight] = useState("");
  const [error, setError] = useState("");

  const load = () => {
    const q = new URLSearchParams({ type, includeInactive: showInactive ? "1" : "0", search });
    setLoading(true);
    fetch(`/api/master-data?${q}`).then((r) => r.json()).then((d) => setValues(d.values || [])).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(load, [type, showInactive, search]);
  useEffect(() => { fetch("/api/auth/me").then((r) => r.json()).then((d) => setRole(d.user?.role || "")).catch(() => {}); }, []);

  const canManage = role === "CHIEF_ADMIN";

  async function add(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const res = await fetch("/api/master-data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, label: newLabel }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not add value"); return; }
    setNewLabel("");
    load();
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setError("");
    const res = await fetch(`/api/master-data/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not update value"); return; }
    setEditing(null);
    load();
  }

  return (
    <div>
      <PageHeader title="Master data" subtitle="Configurable lists (spec §16). Add, rename or deactivate — never hard-delete a referenced value, so history stays linked.">
      <a className={btnSecondary} href={`/api/exports/master-data?format=csv&type=${type}`}>CSV</a>
      <a className={btnSecondary} href={`/api/exports/master-data?format=xlsx&type=${type}`}>Excel</a>
      <a className={btnSecondary} href={`/api/exports/master-data?format=pdf&type=${type}`}>PDF</a>
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-2">
        {TYPES.map((t) => (
          <button key={t.key} onClick={() => { setType(t.key); setEditing(null); }} className={`rounded-full px-3 py-1.5 text-sm ${type === t.key ? "bg-teal-700 text-white" : "border border-slate-300 bg-white text-slate-600 hover:bg-slate-50"}`}>
            {t.label}
          </button>
        ))}
      </div>
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <input className={`${inputCls} max-w-xs`} placeholder="Search label" value={search} onChange={(e) => setSearch(e.target.value)} />
          <label className="flex items-center gap-2 text-sm text-slate-600">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> Show deactivated
          </label>
          <span className="ml-auto text-sm text-slate-500">{values.length} values</span>
        </div>
        {canManage && (
          <form onSubmit={add} className="mb-4 flex gap-2">
            <input className={`${inputCls} max-w-sm`} placeholder={`Add a ${TYPES.find((t) => t.key === type)?.label.slice(0, -1).toLowerCase()}…`} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} required />
            <button type="submit" className={btnPrimary}>Add</button>
          </form>
        )}
        {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
        {loading ? (
          <p className="text-sm text-slate-500">Loading values…</p>
        ) : values.length === 0 ? (
          <p className="text-sm text-slate-500">No values yet. {canManage ? "Add the first one above." : "Ask the Chief Admin to add values."}</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left text-xs uppercase text-slate-400"><th className="py-2">Label</th><th className="py-2">Weight</th><th className="py-2">State</th>{canManage && <th className="py-2">Actions</th>}</tr></thead>
            <tbody>
              {values.map((v) => (
                <tr key={v.id} className="border-b last:border-0">
                  <td className="py-2 font-medium text-slate-800">
                    {editing?.id === v.id ? (
                      <input className={inputCls} value={editLabel} onChange={(e) => setEditLabel(e.target.value)} />
                    ) : v.label}
                  </td>
                  <td className="py-2 text-slate-600">
                    {editing?.id === v.id ? (
                      <input className={inputCls} type="number" step="0.01" placeholder="Weight (t) — work components" value={editWeight} onChange={(e) => setEditWeight(e.target.value)} />
                    ) : v.weight ?? "—"}
                  </td>
                  <td className="py-2"><span className={`rounded-full px-2 py-0.5 text-xs ${v.is_active ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500"}`}>{v.is_active ? "Active" : "Inactive"}</span></td>
                  {canManage && (
                    <td className="py-2">
                      {editing?.id === v.id ? (
                        <span className="flex gap-2">
                          <button className="text-sm font-medium text-teal-700" onClick={async () => await patch(v.id, { label: editLabel, weight: editWeight === "" ? null : Number(editWeight) })}>Save</button>
                          <button className="text-sm text-slate-500" onClick={() => setEditing(null)}>Cancel</button>
                        </span>
                      ) : (
                        <span className="flex gap-3">
                          <button className="text-sm font-medium text-teal-700" onClick={() => { setEditing(v); setEditLabel(v.label); setEditWeight(v.weight?.toString() ?? ""); }}>Rename</button>
                          <button className="text-sm text-slate-600" onClick={async () => await patch(v.id, { isActive: v.is_active ? false : true })}>
                            {v.is_active ? "Deactivate" : "Reactivate"}
                          </button>
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-4 text-xs text-slate-400">
          Renaming keeps the same internal id, so old transactions stay linked. Deactivated values disappear from new-entry dropdowns but remain in historical reports.
          {type === "WORK_COMPONENT" && " Work-component weight (t) is the configurable phase weight for claims (spec §13 placeholder)."}
        </p>
      </Card>
    </div>
  );
}
