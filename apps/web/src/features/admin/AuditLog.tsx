"use client";

import { useCallback, useEffect, useState } from "react";
import { LuScrollText } from "react-icons/lu";
import { EmptyState } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

interface Entry { id: string; actorEmail: string; action: string; details: Record<string, string>; createdAt: string }
const PAGE = 50;
const ACTIONS: Record<string, string> = {
  "evals.started": "Started evals",
  "organization.created": "Created an organization",
  "invitation.sent": "Invited a new owner",
  "invitation.resent": "Resent an invitation",
  "invitation.revoked": "Revoked an invitation",
  "organization.suspended": "Suspended an organization",
  "organization.reactivated": "Reactivated an organization",
  "user.disabled": "Disabled an account",
  "user.enabled": "Enabled an account",
  "owner_invitation.resent": "Resent an owner invitation",
  "owner_invitation.revoked": "Revoked an owner invitation",
  "platform_admin.granted": "Saved a platform admin",
  "platform_admin.removed": "Removed a platform admin",
  "github_app.created": "Set up GitHub",
  "github_app.removed": "Removed the GitHub setup",
};

/** What platform admins did, newest first. Entries cannot be changed. */
export function AuditLog() {
  const [entries, setEntries] = useState<Entry[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");
  const [q, setQ] = useState("");
  const [action, setAction] = useState("");

  const load = useCallback(async (before?: string) => {
    try {
      const query = new URLSearchParams({ limit: String(PAGE), ...(q.trim() && { q: q.trim() }), ...(action && { action }), ...(before && { before }) });
      const { data } = await api<{ data: Entry[] }>(`/admin/audit-log?${query}`);
      setEntries((current) => (before ? [...(current ?? []), ...data] : data));
      setMore(data.length === PAGE);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [q, action]);
  useEffect(() => { void load(); }, [load]);

  return (
    <div className="stack">
    <div className="row" style={{ flexWrap: "wrap" }}>
      <input className="input" style={{ width: 260 }} aria-label="Search by who" placeholder="Search by who did it" value={q} onChange={(e) => setQ(e.target.value)} />
      <select className="select" style={{ width: "auto" }} aria-label="Filter by action" value={action} onChange={(e) => setAction(e.target.value)}>
        <option value="">All actions</option>
        {Object.entries(ACTIONS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </div>
    <section className="card" aria-label="Audit log" style={{ overflowX: "auto" }}>
      {error && <p className="error-text card-pad" role="alert">{error}</p>}
      {!entries && !error && <p className="muted small card-pad">Loading…</p>}
      {entries?.length === 0 && <EmptyState icon={<LuScrollText />} title="Nothing to show" body="Actions by platform admins appear here." />}
      {!!entries?.length && (
        <table className="table">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} data-testid="audit-row">
                <td className="small" suppressHydrationWarning>{formatDateTime(Date.parse(e.createdAt))}</td>
                <td>{e.actorEmail}</td>
                <td>{ACTIONS[e.action] ?? e.action}</td>
                <td className="small muted">{Object.values(e.details).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && <div className="card-pad"><button className="btn btn-secondary btn-sm" onClick={() => void load(entries!.at(-1)!.createdAt)}>Load older</button></div>}
    </section>
    </div>
  );
}
