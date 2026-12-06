"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { btnPrimary, inputCls, labelCls } from "@/components/ui";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(data.error || "Sign-in failed");
      setBusy(false);
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#fafafa] px-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-200/80 bg-white p-8 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-teal-700 text-base font-bold text-white">
            T
          </div>
          <div>
            <div className="text-lg font-bold tracking-wide text-slate-900">TAICON</div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-teal-700">ERP Control Center</div>
          </div>
        </div>
        <h1 className="mb-1 text-lg font-semibold tracking-tight text-slate-900">Sign in</h1>
        <p className="mb-5 text-sm text-slate-500">Exactly four accounts exist: HR, Finance, Admin and Chief Admin.</p>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className={labelCls} htmlFor="username">Username</label>
            <input id="username" className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="chief.admin" autoComplete="username" required />
          </div>
          <div>
            <label className={labelCls} htmlFor="password">Password</label>
            <input id="password" type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <button type="submit" disabled={busy} className={`${btnPrimary} w-full`}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        <p className="mt-5 text-xs leading-relaxed text-slate-400">
          Rebuild complete (Chunks 0–14). Seeded accounts: chief.admin, hr.manager, finance.manager, site.admin.
        </p>
      </div>
    </main>
  );
}
