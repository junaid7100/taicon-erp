"use client";

import { useEffect, useState } from "react";
import { Card, PageHeader, btnPrimary, btnSecondary, inputCls, labelCls } from "@/components/ui";

interface User { id: string; full_name: string; username: string; role: string; status: string; password_status: string; created_at: string }

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState("");
  const [tempPassword, setTempPassword] = useState("");
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ fullName: "", username: "", role: "HR" });

  const load = () => { setLoading(true); fetch("/api/users").then((r) => r.json()).then((d) => setUsers(d.users || [])).catch(() => {}).finally(() => setLoading(false)); };
  useEffect(() => {
    load();
    fetch("/api/auth/me").then((r) => r.json()).then((d) => setMe(d.user?.id || "")).catch(() => {});
  }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(""); setTempPassword("");
    const res = await fetch("/api/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.error || "Could not create user"); return; }
    setTempPassword(data.temporaryPassword || "");
    setShowForm(false);
    load();
  }

  async function resetPassword(id: string) {
    const res = await fetch(`/api/users/${id}/reset-password`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (res.ok) setTempPassword(data.temporaryPassword || "");
  }

  async function toggle(id: string) {
    await fetch(`/api/users/${id}/deactivate`, { method: "POST" });
    load();
  }

  return (
    <div>
      <PageHeader title="Users" subtitle="Account lifecycle, roles, and temporary password issuance. Exactly 4 accounts (spec §3).">
        <button className={btnPrimary} onClick={() => setShowForm(!showForm)}>Create user</button>
      </PageHeader>
      {tempPassword && (
        <Card className="mb-4 border-amber-300 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-800">Temporary password (shown once — copy it now): <code className="font-mono">{tempPassword}</code></p>
        </Card>
      )}
      {error && <p className="mb-3 text-sm text-red-700">{error}</p>}
      {showForm && (
        <Card className="mb-5 p-5">
          <p className="mb-3 text-sm text-slate-500">A 12-character temporary password will be generated upon creation.</p>
          <form onSubmit={create} className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div><label className={labelCls}>Full name *</label><input className={inputCls} placeholder="e.g. Tariq Al-Otaibi" value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} required /></div>
            <div><label className={labelCls}>Username *</label><input className={inputCls} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required /><p className="mt-1 text-xs text-slate-400">2–50 characters: a-z, 0-9, ., _, -</p></div>
            <div>
              <label className={labelCls}>Role *</label>
              <select className={inputCls} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {["HR", "FINANCE", "ADMIN", "CHIEF_ADMIN"].map((r) => <option key={r} value={r}>{r === "CHIEF_ADMIN" ? "Chief Admin" : r === "ADMIN" ? "Admin" : r}</option>)}
              </select>
            </div>
            <div className="flex gap-2 md:col-span-3">
              <button type="submit" className={btnPrimary}>Create user</button>
              <button type="button" className={btnSecondary} onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </form>
        </Card>
      )}
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="border-b text-left text-xs uppercase text-slate-400"><th className="px-4 py-3">Name</th><th className="px-4 py-3">Username</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Password</th><th className="px-4 py-3">Created</th><th className="px-4 py-3">Actions</th></tr></thead>
          <tbody>
            {loading && users.length === 0 && (
              <tr><td colSpan={7} className="px-4 py-3 text-sm text-slate-500">Loading users…</td></tr>
            )}
            {users.map((u) => (
              <tr key={u.id} className="border-b last:border-0">
                <td className="px-4 py-3 font-medium text-slate-800">{u.full_name}{u.id === me ? " (You)" : ""}</td>
                <td className="px-4 py-3 text-slate-600">{u.username}</td>
                <td className="px-4 py-3 text-slate-600">{u.role}</td>
                <td className="px-4 py-3 text-slate-600">{u.status}</td>
                <td className="px-4 py-3 text-slate-600">{u.password_status}</td>
                <td className="px-4 py-3 text-slate-600">{new Date(u.created_at).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</td>
                <td className="px-4 py-3">
                  {u.id !== me && (
                    <span className="flex gap-3">
                      <button className="text-sm font-medium text-teal-700" onClick={async () => await resetPassword(u.id)} title="Reset password to temporary">Reset password</button>
                      <button className="text-sm text-slate-600" onClick={async () => await toggle(u.id)}>{u.status === "ACTIVE" ? "Deactivate" : "Reactivate"}</button>
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
