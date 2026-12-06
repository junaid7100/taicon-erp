"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { allNavLinks } from "@/lib/nav";

interface Company { id: string; name: string }

export default function TopBar({ onMenu }: { onMenu: () => void }) {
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
    <header className="sticky top-0 z-40 flex items-center gap-2 border-b border-slate-200/80 bg-white/85 px-4 py-3 backdrop-blur sm:gap-3 sm:px-6">
      <button
        onClick={onMenu}
        className="rounded-xl border border-slate-200 px-2.5 py-1.5 text-sm text-slate-600 transition hover:bg-slate-50 md:hidden"
        aria-label="Open navigation"
      >
        ☰
      </button>
      <div className="min-w-0 truncate text-sm text-slate-400">
        Workspace&nbsp;/&nbsp;<span className="font-medium text-slate-800">{pageTitle}</span>
      </div>
      <div className="flex-1" />
      <select
        value={companyId}
        onChange={(e) => { setCompanyId(e.target.value); localStorage.setItem("taicon_company", e.target.value); }}
        className="hidden rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 shadow-sm outline-none transition focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15 sm:block"
        aria-label="Select company"
      >
        <option value="">Select company</option>
        {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
      <button onClick={() => setPaletteOpen(true)} className="hidden rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-600 shadow-sm transition hover:bg-slate-50 sm:block">
        Search workspace <span className="ml-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-400">⌘K</span>
      </button>
      <div className="relative">
        <button onClick={() => setNotifOpen(!notifOpen)} className="relative rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-600 shadow-sm transition hover:bg-slate-50">
          <span className="hidden sm:inline">Notifications</span>
          <svg className="h-4 w-4 sm:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
            <path d="M13.7 21a2 2 0 0 1-3.4 0" />
          </svg>
          {notifications.length > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-600 px-1.5 py-px text-[10px] font-semibold text-white">{notifications.length}</span>}
        </button>
        {notifOpen && (
          <div className="absolute right-0 z-50 mt-2 w-80 rounded-2xl border border-slate-200/80 bg-white p-3 shadow-[0_8px_24px_rgba(15,23,42,0.10)]">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-400">Needs attention</div>
            {notifications.length === 0 ? (
              <p className="text-sm text-slate-500">Nothing needs attention right now.</p>
            ) : (
              notifications.map((n, i) => (
                <div key={i} className="mb-2 rounded-xl bg-slate-50 p-2.5 last:mb-0">
                  <div className="text-sm font-medium text-slate-800">{n.title}</div>
                  <div className="text-xs text-slate-500">{n.body}</div>
                  {n.link && <button className="mt-0.5 text-xs font-medium text-teal-700 hover:text-teal-800" onClick={() => { setNotifOpen(false); router.push(n.link!); }}>Review →</button>}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {paletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-6" onClick={() => setPaletteOpen(false)}>
          <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search destinations"
              className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm outline-none transition focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
            />
            <div className="mt-2 max-h-80 overflow-y-auto">
              {results.map((l) => (
                <button
                  key={l.href + l.label}
                  onClick={() => { setPaletteOpen(false); router.push(l.href); }}
                  className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50"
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
