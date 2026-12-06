"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";
import { formatRiyadh } from "@/lib/dates";

interface Group {
  id: string; label: string; description: string; supported: boolean; stubReason: string | null;
  naturalKeyLabel: string; order: number;
  fields: { key: string; header: string; required: boolean; type: string; masterType: string | null; options: string[] | null; example: string }[];
}
interface Run {
  id: string; fileName: string; entity: string; sheet: string | null; sheets: string[];
  status: string; headers: string[]; rowsTotal: number; rowsOk: number; rowsFailed: number; rowsDuplicate: number;
  mapping: Record<string, string | null> | null;
  validation: { total: number; ok: number; failed: number; duplicates: number;
    unmappedValues: { field: string; value: string; rows: number[] }[];
    fileTotals: { months: Record<string, { count: number; amount: number }>; totalAmount: number };
    rows: { rowNo: number; errors: string[]; duplicate: boolean; duplicateMessage: string | null }[];
    preview: { rowNo: number; summary: string }[] } | null;
  reconciliation: { months: Record<string, { fileRows: number; fileAmount: number; importedRows: number; importedAmount: number; difference: number; balanced: boolean }>;
    fileTotalAmount: number; importedTotalAmount: number; totalDifference: number; balanced: boolean;
    balances: Record<string, unknown>; warnings: string[] } | null;
  createdAt: string;
}

export default function ImportClient() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [entity, setEntity] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState("");
  const [selected, setSelected] = useState<Run | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => {
    Promise.all([
      fetch("/api/import/groups").then((r) => r.json()),
      fetch("/api/import/runs").then((r) => r.json()),
    ]).then(([g, r]) => {
      setGroups(g.groups || []);
      setRuns(r.runs || []);
      setLoading(false);
    }).catch(() => setLoading(false));
  };
  useEffect(() => { load(); }, []);

  const group = groups.find((g) => g.id === entity);
  const supported = groups.filter((g) => g.supported).sort((a, b) => a.order - b.order);
  const stubbed = groups.filter((g) => !g.supported);

  async function upload() {
    if (!file || !entity) { setNotice("Choose an entity group and a file first."); return; }
    setBusy("upload"); setNotice("");
    const form = new FormData();
    form.append("file", file);
    form.append("entity", entity);
    if (sheet) form.append("sheet", sheet);
    const res = await fetch("/api/import/runs", { method: "POST", body: form });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) { setNotice(data.error || "Upload failed."); return; }
    setNotice(`Uploaded ${file.name} — ${data.run.rowCount} rows on sheet ${data.run.sheet}. Map the columns, then validate.`);
    setSelected(data.run);
    setMapping({});
    load();
  }

  async function openRun(id: string) {
    const res = await fetch(`/api/import/runs/${id}`);
    const data = await res.json();
    if (res.ok) {
      setSelected(data.run);
      setMapping(data.run.mapping || {});
      setEntity(data.run.entity);
    }
  }

  async function validate() {
    if (!selected) return;
    setBusy("validate"); setNotice("");
    const res = await fetch(`/api/import/runs/${selected.id}/validate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mapping, sheet: sheet || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) { setNotice(data.error || "Validation failed."); return; }
    setMapping(data.suggestedMapping || mapping);
    setNotice(`Dry run: ${data.validation.ok} of ${data.validation.total} rows valid, ${data.validation.failed} failed, ${data.validation.duplicates} duplicates. Nothing was written.`);
    await openRun(selected.id);
  }

  async function confirmImport() {
    if (!selected) return;
    setBusy("confirm"); setNotice("");
    const res = await fetch(`/api/import/runs/${selected.id}/confirm`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) { setNotice(data.error || "Import failed."); return; }
    setNotice(`Imported ${data.imported} rows (${data.failed} failed, ${data.duplicates} duplicates). See the reconciliation report below.`);
    await openRun(selected.id);
    load();
  }

  if (loading) return <div><PageHeader title="Historical import" subtitle="Loading…" /><Card className="p-6 text-sm text-slate-500">Loading import tool…</Card></div>;

  return (
    <div>
      <PageHeader title="Historical import" subtitle="Import historical data from spreadsheets (spec §20). Chief Admin only. Upload → map columns → validate (dry run, nothing written) → confirm → reconciliation. Every imported row keeps a migration reference to its source file, sheet and row.">
        <a className={btnSecondary} href="/reports">All reports</a>
      </PageHeader>

      {notice && <Card className="mb-4 border-teal-200 bg-teal-50 p-4 text-sm text-teal-900">{notice}</Card>}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">1 · Upload a spreadsheet</h2>
          <p className="mt-1 text-sm text-slate-600">CSV or Excel (.xlsx), up to 5 MB and 2,000 rows per file. Import master records first (companies, projects, master data, employees, equipment, vendors, items, stores, structures), then transactions.</p>
          <div className="mt-4 space-y-3">
            <div>
              <label className={labelCls}>Entity group</label>
              <select className={inputCls} value={entity} onChange={(e) => { setEntity(e.target.value); setSheet(""); setMapping({}); }}>
                <option value="">Choose an entity group…</option>
                {supported.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
              </select>
              {group && <p className="mt-1 text-xs text-slate-500">{group.description} Natural key: {group.naturalKeyLabel}.</p>}
            </div>
            <div>
              <label className={labelCls}>File</label>
              <input type="file" accept=".csv,.xlsx,.xls" className={inputCls} onChange={(e) => setFile(e.target.files?.[0] || null)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className={btnPrimary} disabled={busy === "upload" || !file || !entity} onClick={upload}>{busy === "upload" ? "Uploading…" : "Upload"}</button>
              {entity && <a className={btnSecondary} href={`/api/import/templates/${entity}`}>Download template ({group?.label})</a>}
            </div>
            <p className="text-xs text-slate-500">Templates carry the exact expected columns (the Chunk 8 export formats where they exist) plus one example row.</p>
          </div>
          <h3 className="mt-6 font-semibold text-slate-900">Not importable — by design</h3>
          <ul className="mt-2 space-y-2 text-sm text-slate-600">
            {stubbed.map((g) => (
              <li key={g.id}><span className="font-medium text-slate-800">{g.label}</span> — {g.stubReason}</li>
            ))}
          </ul>
        </Card>

        <Card className="p-5">
          <h2 className="font-semibold text-slate-900">Import runs</h2>
          <p className="mt-1 text-sm text-slate-600">Every run is a record — reopen it later to see its validation, its rows and its reconciliation.</p>
          {runs.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No imports yet. Historical data has not been imported — this tool is ready for the future import.</p>
          ) : (
            <table className="mt-3 w-full text-sm">
              <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">File</th><th className="py-1 pr-2">Entity</th><th className="py-1 pr-2">Status</th><th className="py-1 pr-2">Rows</th><th className="py-1">Imported</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="py-2 pr-2"><button className="text-left text-teal-700 underline" onClick={async () => await openRun(r.id)}>{r.fileName}</button><div className="text-xs text-slate-400">{formatRiyadh(r.createdAt)}</div></td>
                    <td className="py-2 pr-2">{r.entity}</td>
                    <td className="py-2 pr-2">{r.status}</td>
                    <td className="py-2 pr-2">{r.rowsTotal}</td>
                    <td className="py-2">{r.rowsOk} ok · {r.rowsFailed} failed · {r.rowsDuplicate} dup</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      {selected && (() => {
        const sg = groups.find((g) => g.id === selected.entity);
        const v = selected.validation;
        return (
          <Card className="mt-4 p-5">
            <h2 className="font-semibold text-slate-900">Run: {selected.fileName} — {sg?.label || selected.entity}</h2>
            <p className="mt-1 text-sm text-slate-600">Status: {selected.status} · Sheet: {selected.sheet} ({selected.sheets.join(", ")}) · {selected.rowsTotal} rows · Created {formatRiyadh(selected.createdAt)}</p>

            <h3 className="mt-5 font-semibold text-slate-900">2 · Column mapping</h3>
            <p className="text-sm text-slate-600">Suggested mappings are pre-filled from the headers. Leave a field blank to skip it. Labels are matched case-insensitively against Master Data — spellings that do not match are reported in the dry run, never silently created.</p>
            {sg && (
              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                {sg.fields.map((f) => (
                  <div key={f.key} className="flex items-center gap-2">
                    <label className="w-44 shrink-0 text-sm text-slate-700">{f.header}{f.required ? " *" : ""}</label>
                    <select className={inputCls} value={mapping[f.key] || ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || null })}>
                      <option value="">— not mapped —</option>
                      {selected.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <button className={btnPrimary} disabled={busy === "validate" || selected.status === "COMPLETED"} onClick={validate}>{busy === "validate" ? "Validating…" : "3 · Validate (dry run)"}</button>
              <button className={btnPrimary} disabled={busy === "confirm" || selected.status !== "VALIDATED"} onClick={confirmImport}>{busy === "confirm" ? "Importing…" : "4 · Confirm import"}</button>
            </div>
            {selected.status !== "VALIDATED" && selected.status !== "COMPLETED" && <p className="mt-2 text-xs text-slate-500">Validate first — confirm is disabled until the dry run has passed.</p>}

            {v && (
              <div className="mt-5">
                <h3 className="font-semibold text-slate-900">Dry-run result</h3>
                <p className="text-sm text-slate-600">{v.ok} valid · {v.failed} failed · {v.duplicates} duplicates, of {v.total} rows. File total: SAR {v.fileTotals.totalAmount.toLocaleString("en-US")}.</p>
                {v.unmappedValues.length > 0 && (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    <p className="font-medium">Unmapped values (not in Master Data)</p>
                    <ul className="mt-1 list-disc pl-5">{v.unmappedValues.map((u, i) => <li key={i}>{u.field}: “{u.value}” — rows {u.rows.join(", ")}</li>)}</ul>
                  </div>
                )}
                {v.preview.length > 0 && (
                  <div className="mt-3">
                    <p className="text-sm font-medium text-slate-800">Preview — first rows that will be imported</p>
                    <ul className="mt-1 list-disc pl-5 text-sm text-slate-600">{v.preview.map((p) => <li key={p.rowNo}>Row {p.rowNo}: {p.summary}</li>)}</ul>
                  </div>
                )}
                {v.rows.filter((r) => r.errors.length > 0 || r.duplicate).length > 0 && (
                  <table className="mt-3 w-full text-sm">
                    <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Row</th><th className="py-1">Problem</th></tr></thead>
                    <tbody>
                      {v.rows.filter((r) => r.errors.length > 0 || r.duplicate).map((r) => (
                        <tr key={r.rowNo} className="border-t border-slate-100">
                          <td className="py-1 pr-2">{r.rowNo}</td>
                          <td className="py-1">{r.duplicate ? r.duplicateMessage : r.errors.join("; ")}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            )}

            {selected.reconciliation && (
              <div className="mt-5">
                <h3 className="font-semibold text-slate-900">Reconciliation report</h3>
                <p className="text-sm text-slate-600">
                  File total SAR {selected.reconciliation.fileTotalAmount.toLocaleString("en-US")} · Imported SAR {selected.reconciliation.importedTotalAmount.toLocaleString("en-US")} · Difference SAR {selected.reconciliation.totalDifference.toLocaleString("en-US")} — {selected.reconciliation.balanced ? "balanced" : "NOT balanced (rows failed or were duplicates — see the dry run)"}.
                </p>
                <table className="mt-3 w-full text-sm">
                  <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2">Month</th><th className="py-1 pr-2">File rows</th><th className="py-1 pr-2">File amount</th><th className="py-1 pr-2">Imported rows</th><th className="py-1 pr-2">Imported amount</th><th className="py-1">Balanced</th></tr></thead>
                  <tbody>
                    {Object.entries(selected.reconciliation.months).map(([m, x]) => (
                      <tr key={m} className="border-t border-slate-100">
                        <td className="py-1 pr-2">{m}</td><td className="py-1 pr-2">{x.fileRows}</td><td className="py-1 pr-2">SAR {x.fileAmount.toLocaleString("en-US")}</td>
                        <td className="py-1 pr-2">{x.importedRows}</td><td className="py-1 pr-2">SAR {x.importedAmount.toLocaleString("en-US")}</td>
                        <td className="py-1">{x.balanced ? "Yes" : `No — difference SAR ${x.difference.toLocaleString("en-US")}`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {selected.reconciliation.balances && Object.keys(selected.reconciliation.balances).length > 0 && (
                  <pre className="mt-3 overflow-x-auto rounded bg-slate-50 p-3 text-xs text-slate-600">{JSON.stringify(selected.reconciliation.balances, null, 2)}</pre>
                )}
                {selected.reconciliation.warnings.length > 0 && (
                  <div className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                    <p className="font-medium">Warnings</p>
                    <ul className="mt-1 list-disc pl-5">{selected.reconciliation.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
                  </div>
                )}
                <p className="mt-3 text-xs text-slate-500">Every imported row keeps its migration reference (file # sheet:row) in the import log — reopen this run any time to trace a record back to its spreadsheet row.</p>
              </div>
            )}
          </Card>
        );
      })()}
    </div>
  );
}
