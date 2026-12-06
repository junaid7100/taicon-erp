"use client";

import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import type { SessionUser } from "@/lib/db";

export default function Shell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen bg-slate-50">
      <Sidebar role={user.role} fullName={user.fullName} username={user.username} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="flex-1 p-5">{children}</main>
        <footer className="border-t border-slate-200 bg-white px-5 py-3 text-xs text-slate-400">
          Signed in as {user.fullName}, {user.role === "CHIEF_ADMIN" ? "Chief Admin" : user.role} · TAICON ERP — rebuild complete (Chunks 0–9) · All amounts in SAR
        </footer>
      </div>
    </div>
  );
}
