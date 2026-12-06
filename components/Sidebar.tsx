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

export default function Sidebar({ role, fullName, username }: { role: Role; fullName: string; username: string }) {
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

  return (
    <aside className={`${collapsed ? "w-16" : "w-64"} flex shrink-0 flex-col border-r border-slate-200 bg-white transition-all`}>
      <div className="flex items-center justify-between px-4 py-4">
        {!collapsed && (
          <div>
            <div className="text-lg font-bold tracking-wide text-slate-900">TAICON</div>
            <div className="text-[10px] font-semibold uppercase tracking-widest text-teal-700">ERP Control Center</div>
          </div>
        )}
        <button
          onClick={() => setCollapsed(!collapsed)}
          className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50"
          title={collapsed ? "Expand navigation" : "Collapse navigation"}
        >
          {collapsed ? "»" : "«"}
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-4">
        {groups.map((g) => {
          const open = openGroups[g.title] ?? true;
          return (
            <div key={g.title} className="mb-1">
              <button
                onClick={() => setOpenGroups({ ...openGroups, [g.title]: !open })}
                className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400 hover:bg-slate-50"
              >
                {!collapsed && <span>{g.title}</span>}
                {!collapsed && <span>{open ? "▾" : "▸"}</span>}
              </button>
              {open &&
                g.links.map((l) => {
                  const active = pathname === l.href;
                  return (
                    <Link
                      key={l.href + l.label}
                      href={l.href}
                      title={l.label}
                      className={`mb-0.5 block rounded-md px-2 py-1.5 text-sm ${active ? "bg-teal-50 font-medium text-teal-800" : "text-slate-600 hover:bg-slate-50"}`}
                    >
                      {collapsed ? l.label.charAt(0) : l.label}
                      {l.chunk > 0 && !collapsed && <span className="ml-2 rounded bg-slate-100 px-1 text-[10px] text-slate-400">Ch {l.chunk}</span>}
                    </Link>
                  );
                })}
            </div>
          );
        })}
      </nav>
      <div className="border-t border-slate-200 p-3">
        {!collapsed && (
          <div className="mb-2 px-1">
            <div className="text-sm font-medium text-slate-900">{fullName}</div>
            <div className="text-xs text-slate-500">{ROLE_LABEL[role]} · {username}</div>
          </div>
        )}
        <button onClick={signOut} className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50">
          Sign out
        </button>
      </div>
    </aside>
  );
}
