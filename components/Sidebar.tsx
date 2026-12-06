"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { navForRole } from "@/lib/nav";
import type { Role } from "@/lib/db";

const ROLE_LABEL: Record<Role, string> = {
  CHIEF_ADMIN: "Chief Admin",
  ADMIN: "Admin",
  HR: "HR",
  FINANCE: "Finance",
};

export default function Sidebar({
  role,
  fullName,
  username,
  mobileOpen,
  onCloseMobile,
}: {
  role: Role;
  fullName: string;
  username: string;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const groups = navForRole(role);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  // forceExpanded: the mobile drawer always shows full labels, even if the
  // desktop sidebar was left collapsed.
  const renderBody = (forceExpanded: boolean) => {
    const showLabels = forceExpanded || !collapsed;
    return (
    <>
      <div className="flex items-center justify-between px-4 pb-2 pt-5">
        {showLabels && (
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-700 text-sm font-bold text-white">
              T
            </div>
            <div>
              <div className="text-[15px] font-bold leading-none tracking-wide text-slate-900">TAICON</div>
              <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-teal-700">
                ERP Control Center
              </div>
            </div>
          </div>
        )}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="hidden rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-500 transition hover:bg-slate-50 md:block"
          title={collapsed ? "Expand navigation" : "Collapse navigation"}
        >
          {collapsed ? "»" : "«"}
        </button>
        <button
          onClick={onCloseMobile}
          className="rounded-lg border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50 md:hidden"
          aria-label="Close navigation"
        >
          ✕
        </button>
      </div>
      <nav className="taicon-scroll flex-1 overflow-y-auto px-2.5 pb-4 pt-2">
        {groups.map((g) => {
          const open = openGroups[g.title] ?? true;
          return (
            <div key={g.title} className="mb-1.5">
              <button
                onClick={() => setOpenGroups({ ...openGroups, [g.title]: !open })}
                className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-400 transition hover:bg-slate-50 hover:text-slate-500"
              >
                {showLabels && <span>{g.title}</span>}
                {showLabels && <span className="text-slate-300">{open ? "▾" : "▸"}</span>}
              </button>
              {open &&
                g.links.map((l) => {
                  const active = pathname === l.href;
                  return (
                    <Link
                      key={l.href + l.label}
                      href={l.href}
                      title={l.label}
                      onClick={onCloseMobile}
                      className={`mb-0.5 flex items-center gap-2 rounded-lg px-2.5 py-[7px] text-sm transition ${
                        active
                          ? "bg-teal-50 font-medium text-teal-800 shadow-[inset_2px_0_0_#0f766e]"
                          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      }`}
                    >
                      <span className="min-w-0 truncate">{showLabels ? l.label : l.label.charAt(0)}</span>
                      {l.chunk > 0 && showLabels && (
                        <span className="ml-auto shrink-0 rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                          Ch {l.chunk}
                        </span>
                      )}
                    </Link>
                  );
                })}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-slate-200/80 p-3">
        {showLabels && (
          <div className="mb-2.5 px-1.5">
            <div className="truncate text-sm font-medium text-slate-900">{fullName}</div>
            <div className="text-xs text-slate-500">
              {ROLE_LABEL[role]} · {username}
            </div>
          </div>
        )}
        <button
          onClick={signOut}
          className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
        >
          Sign out
        </button>
      </div>
    </>
    );
  };

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`${
          collapsed ? "w-[4.25rem]" : "w-64"
        } sticky top-0 hidden h-screen shrink-0 flex-col border-r border-slate-200/80 bg-white transition-all md:flex`}
      >
        {renderBody(false)}
      </aside>
      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={onCloseMobile} />
          <aside className="absolute inset-y-0 left-0 flex w-72 flex-col bg-white shadow-xl">{renderBody(true)}</aside>
        </div>
      )}
    </>
  );
}
