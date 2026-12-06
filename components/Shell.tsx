"use client";

import { useState } from "react";
import Sidebar from "@/components/Sidebar";
import TopBar from "@/components/TopBar";
import type { SessionUser } from "@/lib/db";

export default function Shell({ user, children }: { user: SessionUser; children: React.ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  return (
    <div className="flex min-h-screen bg-[#fafafa]">
      <Sidebar
        role={user.role}
        fullName={user.fullName}
        username={user.username}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar onMenu={() => setMobileNavOpen(true)} />
        <main className="taicon-content mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6">
          {children}
        </main>
        <footer className="border-t border-slate-200/80 bg-white px-6 py-3 text-xs text-slate-400">
          Signed in as {user.fullName}, {user.role === "CHIEF_ADMIN" ? "Chief Admin" : user.role} · TAICON ERP — rebuild
          complete (Chunks 0–14) · All amounts in SAR
        </footer>
      </div>
    </div>
  );
}
