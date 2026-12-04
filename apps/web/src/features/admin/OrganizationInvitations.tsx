"use client";

import { useState } from "react";
import { formatDate } from "@/lib/format";
import { Pager } from "./Pager";
import { usePage } from "./usePage";

interface Invitation { id: string; email: string; role: string; status: string; createdAt: string; organization: string }

/** Invitations into existing organizations, sent by their admins or for a new customer's owner. */
export function OrganizationInvitations() {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const { rows, total, offset, setOffset, error } = usePage<Invitation>("/admin/member-invitations", { q: q.trim(), status });

  return (
    <div className="stack" style={{ marginTop: 32 }}>
      <h2 style={{ margin: 0, fontSize: 18 }}>Invitations into organizations</h2>
      <div className="row" style={{ flexWrap: "wrap" }}>
        <input className="input" style={{ width: 280 }} aria-label="Search organization invitations" placeholder="Search by email or organization" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ width: "auto" }} aria-label="Filter organization invitations" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {["pending", "accepted", "expired", "revoked"].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <section className="card" aria-label="Organization invitations" style={{ overflowX: "auto" }}>
        {error && <p className="error-text card-pad" role="alert">{error}</p>}
        {rows?.length === 0 && <p className="muted small card-pad">None found.</p>}
        {!!rows?.length && (
          <table className="table">
            <thead><tr><th>Email</th><th>Organization</th><th>Role</th><th>Status</th><th>Sent</th></tr></thead>
            <tbody>
              {rows.map((i) => (
                <tr key={i.id} data-testid="organization-invitation-row">
                  <td>{i.email}</td>
                  <td>{i.organization}</td>
                  <td><span className="badge">{i.role}</span></td>
                  <td>{i.status}</td>
                  <td className="small" suppressHydrationWarning>{formatDate(Date.parse(i.createdAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager offset={offset} total={total} onChange={setOffset} />
      </section>
    </div>
  );
}
