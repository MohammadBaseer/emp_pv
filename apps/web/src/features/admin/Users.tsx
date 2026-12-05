"use client";

import { useCallback, useEffect, useState, useRef } from "react";
import { LuSearch, LuUsers } from "react-icons/lu";
import { ConfirmDialog, EmptyState, toast } from "@/components/ui";
import { api, type Me } from "@/lib/api";
import { formatDate } from "@/lib/format";

interface User { id: string; name: string; email: string; createdAt: string; disabledAt: string | null; disabledReason: string | null; organizations: number }
const PAGE = 50;

/** Everyone with an account; a platform admin can disable and enable them. */
export function Users({ me }: { me: Me }) {
  const [users, setUsers] = useState<User[]>();
  const [more, setMore] = useState(false);
  const [q, setQ] = useState("");
  const [error, setError] = useState("");
  const [changing, setChanging] = useState<User>();
  const [reason, setReason] = useState("");

  // Only the newest request may update the list: an earlier search can answer late.
  const newest = useRef(0);
  const load = useCallback(async (before?: string) => {
    const request = ++newest.current;
    try {
      const query = new URLSearchParams({ limit: String(PAGE), ...(q.trim() ? { q: q.trim() } : {}), ...(before ? { before } : {}) });
      const { data } = await api<{ data: User[] }>(`/admin/users?${query}`);
      if (request !== newest.current) return;
      setUsers((current) => (before ? [...(current ?? []), ...data] : data));
      setMore(data.length === PAGE);
      setError("");
    } catch (e) {
      if (request === newest.current) setError((e as Error).message);
    }
  }, [q]);
  useEffect(() => { void load(); }, [load]);

  const change = async (user: User) => {
    const disable = !user.disabledAt;
    setChanging(undefined);
    try {
      await api(`/admin/users/${user.id}/${disable ? "disable" : "enable"}`, "POST", disable && reason.trim() ? { reason: reason.trim() } : {});
      toast(disable ? `${user.email} is disabled` : `${user.email} can sign in again`);
      void load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <div className="stack">
      <div className="search"><LuSearch /><input className="input" placeholder="Search by name or email" aria-label="Search users" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <section className="card" aria-label="Users" style={{ overflowX: "auto" }}>
        {error && <p className="error-text card-pad" role="alert">{error}</p>}
        {!users && !error && <p className="muted small card-pad">Loading…</p>}
        {users?.length === 0 && <EmptyState icon={<LuUsers />} title="No one found" body="Try another search." />}
        {!!users?.length && (
          <table className="table">
            <thead><tr><th>Person</th><th>Organizations</th><th>Joined</th><th>Status</th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} data-testid="user-row">
                  <td><strong>{u.name}</strong><div className="small faint">{u.email}</div></td>
                  <td>{u.organizations}</td>
                  <td className="small" suppressHydrationWarning>{formatDate(Date.parse(u.createdAt))}</td>
                  <td>
                    {u.disabledAt && <div><span className="badge" title={u.disabledReason ?? undefined}>Disabled</span></div>}
                    {u.id !== me.id && (
                      <button className="btn btn-ghost btn-sm" aria-label={`${u.disabledAt ? "Enable" : "Disable"} ${u.email}`} onClick={() => { setReason(""); setChanging(u); }}>
                        {u.disabledAt ? "Enable" : "Disable"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {more && <div className="card-pad"><button className="btn btn-secondary btn-sm" onClick={() => void load(users!.at(-1)!.createdAt)}>Load older</button></div>}
      </section>
      {changing && (
        <ConfirmDialog
          title={`${changing.disabledAt ? "Enable" : "Disable"} ${changing.email}?`}
          body={changing.disabledAt ? "They can sign in again." : "They are signed out everywhere and cannot sign in. Their organizations and work stay."}
          confirmLabel={changing.disabledAt ? "Enable" : "Disable"}
          danger={!changing.disabledAt}
          onCancel={() => setChanging(undefined)}
          onConfirm={() => void change(changing)}
        >
          {!changing.disabledAt && (
            <div className="field"><label htmlFor="disable-reason">Reason (only platform admins see it)</label><input id="disable-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          )}
        </ConfirmDialog>
      )}
    </div>
  );
}
