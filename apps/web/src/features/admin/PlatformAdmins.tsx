"use client";

import { useCallback, useEffect, useState } from "react";
import { LuShieldCheck, LuTrash2 } from "react-icons/lu";
import { ConfirmDialog, toast } from "@/components/ui";
import { api, type Me, type PlatformRole } from "@/lib/api";
import { formatDate } from "@/lib/format";

interface Admin { userId: string; role: PlatformRole; email: string; name: string; createdAt: string; listed: boolean }
const ROLE_NAME: Record<PlatformRole, string> = { super_admin: "Super admin", admin: "Admin" };

/** Who runs the platform. Only super admins change it. */
export function PlatformAdmins({ me }: { me: Me }) {
  const [admins, setAdmins] = useState<Admin[]>();
  const [listed, setListed] = useState<string[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<PlatformRole>("admin");
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<Admin | null>(null);
  const canChange = me.platformRole === "super_admin";

  const load = useCallback(async () => {
    try {
      const result = await api<{ data: Admin[]; listed: string[] }>("/admin/platform-admins");
      setAdmins(result.data);
      setListed(result.listed);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address.");
    setError("");
    try {
      await api("/admin/platform-admins", "POST", { email: email.trim(), role });
    } catch (e) {
      return setError((e as Error).message);
    }
    setEmail("");
    toast("Platform admin saved");
    void load();
  };
  const remove = async (admin: Admin) => {
    setRemoving(null);
    try {
      await api(`/admin/platform-admins/${admin.userId}`, "DELETE");
      toast("Platform admin removed");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    void load();
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 380px", alignItems: "start" }}>
      <div className="stack">
        <section className="card" aria-label="Platform admins" style={{ overflowX: "auto" }}>
          {!admins ? <p className="muted small card-pad">Loading…</p> : admins.length === 0 ? <p className="muted small card-pad">No admins have been added here yet.</p> : (
            <table className="table">
              <thead><tr><th>Person</th><th>Role</th><th>Added</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {admins.map((a) => (
                  <tr key={a.userId} data-testid="platform-admin-row">
                    <td><strong>{a.name}</strong><div className="small faint">{a.email}</div></td>
                    <td><span className="badge">{a.listed ? "Super admin (server setting)" : ROLE_NAME[a.role]}</span></td>
                    <td className="small" suppressHydrationWarning>{formatDate(new Date(a.createdAt).getTime())}</td>
                    <td>{canChange && a.userId !== me.id && <button className="btn btn-ghost btn-sm" aria-label={`Remove ${a.email}`} onClick={() => setRemoving(a)}><LuTrash2 /></button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        {listed.length > 0 && <p className="small muted">Always super admins, from the server setting PLATFORM_ADMIN_EMAILS: {listed.join(", ")}</p>}
      </div>
      <section className="card card-pad stack" aria-label="Add platform admin">
        <div className="card-title"><LuShieldCheck /> Add platform admin</div>
        {canChange ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void add(); }} noValidate>
            <div className="field"><label htmlFor="admin-email">Email of an existing account</label><input id="admin-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            <div className="field">
              <label htmlFor="admin-role">Platform role</label>
              <select id="admin-role" className="select" value={role} onChange={(e) => setRole(e.target.value as PlatformRole)}>
                <option value="admin">Admin</option>
                <option value="super_admin">Super admin</option>
              </select>
              <span className="small faint">{role === "admin" ? "Manages customers and reads the audit log." : "Also manages platform admins and server-wide setup."}</span>
            </div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <button className="btn btn-primary" type="submit">Save platform admin</button>
          </form>
        ) : <p className="small muted" style={{ margin: 0 }}>Only a super admin can add or remove platform admins.</p>}
      </section>
      {removing && (
        <ConfirmDialog title="Remove this platform admin?" body={`${removing.email} loses access to the platform pages. Their account and organizations stay.`}
          confirmLabel="Remove" danger onCancel={() => setRemoving(null)} onConfirm={() => void remove(removing)} />
      )}
    </div>
  );
}
