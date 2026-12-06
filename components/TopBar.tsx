"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { allNavLinks } from "@/lib/nav";

interface Company { id: string; name: string }

export default function TopBar() {
  const router = useRouter();
  const pathname = usePathname();
  const pageTitle = allNavLinks().find((l) => l.href === pathname)?.label ?? "Dashboard";
  const [companies, setCompanies] = useState<Company[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<{ title: string; body: string; link?: string }[]>([]);

  useEffect(() => {
    fetch("/api/companies").then((r) => r.json()).then((d) => setCompanies(d.companies || [])).catch(() => {});
    fetch("/api/notifications").then((r) => r.json()).then((d) => setNotifications(d.notifications || [])).catch(() => {});
    const saved = typeof window !== "undefined" ? localStorage.getItem("taicon_company") || "" : "";
    setCompanyId(saved);
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === "Escape") { setPaletteOpen(false); setNotifOpen(false); }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const results = allNavLinks().filter((l) =>
    (l.label + " " + l.group).toLowerCase().includes(query.toLowerCase())
  );

  return (
    <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-5 py-3">
      <div className="text-sm text-slate-400">Workspace&nbsp;/&nbsp;<span className="font-medium text-slate-700">{pageTitle}</span></div>
      <div className="flex-1" />
      <select
        value={companyId}
        onChange={(e) => { setCompanyId(e.target.value); localStorage.setItem("taicon_company", e.target.value); }}
        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
        aria-label="Select company"
      >
        <option value="">Select company</option>
        {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button onClick={() => setPaletteOpen(true)} className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
        Search workspace (⌘K)
      </button>
      <div className="relative">
        <button onClick={() => setNotifOpen(!notifOpen)} className="relative rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
          Notifications
          {notifications.length > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 text-[10px] text-white">{notifications.length}</span>}
        </button>
        {notifOpen && (
          <div className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Needs attention</div>
            {notifications.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing needs attention right now.</p>
            ) : (
              notifications.map((n, i) => (
                <div key={i} className="mb-2 rounded-lg bg-slate-50 p-2">
                  <div className="text-sm font-medium text-slate-800">{n.title}</div>
                  <div className="text-xs text-slate-500">{n.body}</div>
                  {n.link && <button className="text-xs font-medium text-teal-700" onClick={() => { setNotifOpen(false); router.push(n.link!); }}>Review →</button>}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-6" onClick={() => setPaletteOpen(false)}>
          <div className="w-full max-w-lg rounded-xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search destinations"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-teal-600"
            />
            <div className="mt-2 max-h-80 overflow-y-auto">
              {results.map((l) => (
                <button
                  key={l.href + l.label}
                  onClick={() => { setPaletteOpen(false); router.push(l.href); }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
                >
                  <span>{l.label}</span>
                  <span className="text-xs text-slate-400">{l.group}</span>
                </button>
              ))}
              {results.length === 0 && <p className="px-3 py-2 text-sm text-slate-400">No destination matches.</p>}
            </div>
            <p className="mt-2 text-xs text-slate-400">Current page: {pathname}</p>
          </div>
        </div>
      )}
    </header>
  );
}
