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
    <main className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6">
          <div className="text-xl font-bold tracking-wide text-slate-900">TAICON</div>
          <div className="text-xs font-semibold uppercase tracking-widest text-teal-700">ERP Control Center</div>
        </div>
        <h1 className="mb-1 text-lg font-semibold text-slate-900">Sign in</h1>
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
          Local rebuild — Chunk 0 (Foundation). Seeded accounts: chief.admin, hr.manager, finance.manager, site.admin.
        </p>
      </div>
    </main>
  );
}
