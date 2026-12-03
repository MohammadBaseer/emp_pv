"use client";

import { useCallback, useEffect, useState } from "react";
import { LuCopy, LuMailPlus, LuTrash2, LuUsers } from "react-icons/lu";
import { ConfirmDialog, EmptyState, PageHeader, toast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { api, ROLE_RANK, type Me, type OrgRole } from "@/lib/api";

interface Member { userId: string; name: string; email: string; role: OrgRole }
interface Invitation { id: string; email: string; role: OrgRole; expiresAt: string }

const ROLE_HELP: Record<OrgRole, string> = {
  owner: "Everything, including billing and deleting the organization",
  admin: "Manage members, projects, employees and tools",
  member: "Work with AI employees and tasks",
  viewer: "Read-only",
};

/** People in your organization (real data from the API). */
export function MembersPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [orgId, setOrgId] = useState("");
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [formError, setFormError] = useState("");
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);

  useEffect(() => {
    void api<Me>("GET", "/api/v1/me").then((r) => {
      if (!r.ok) return setLoadError(r.error.message);
      setMe(r.data);
      setOrgId((current) => current || r.data.organizations[0]?.id || "");
    });
  }, []);

  const org = me?.organizations.find((o) => o.id === orgId);
  const canInvite = !!org && ROLE_RANK[org.role] >= ROLE_RANK.admin;

  const load = useCallback(async () => {
    if (!orgId) return;
    const m = await api<{ data: Member[] }>("GET", `/api/v1/orgs/${orgId}/members`);
    if (!m.ok) return setLoadError(m.error.message);
    setMembers(m.data.data);
    if (canInvite) {
      const i = await api<{ data: Invitation[] }>("GET", `/api/v1/orgs/${orgId}/invitations`);
      if (i.ok) setInvitations(i.data.data);
    } else {
      setInvitations([]);
    }
  }, [orgId, canInvite]);

  useEffect(() => { void load(); }, [load]);

  const invite = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setFormError("Enter a valid email address.");
    setFormError("");
    const res = await api<{ email: string; url: string }>("POST", `/api/v1/orgs/${orgId}/invitations`, { email: email.trim(), role });
    if (!res.ok) return setFormError(res.error.message);
    setLink({ email: res.data.email, url: res.data.url });
    setEmail("");
    void load();
  };

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast("Copy failed — select the link and copy it", "error");
    }
  };

  return (
    <>
      <PageHeader crumb={org ? `${org.name} / Members` : "Members"} title="Members" subtitle="The people in your organization and what they can do." />
      {loadError && <p className="error-text" role="alert">{loadError}</p>}
      {me && me.organizations.length === 0 && (
        <div className="card"><EmptyState icon={<LuUsers />} title="You're not in an organization yet" body="Ask an organization admin to invite you." /></div>
      )}
      {me && me.organizations.length > 1 && (
        <div className="field" style={{ maxWidth: 320, marginBottom: 16 }}>
          <label htmlFor="org-select">Organization</label>
          <select id="org-select" className="select" value={orgId} onChange={(e) => { setOrgId(e.target.value); setLink(null); }}>
            {me.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </div>
      )}
      {org && (
        <div className="grid" style={{ gridTemplateColumns: canInvite ? "minmax(0, 1fr) 380px" : "1fr", alignItems: "start" }}>
          <div className="stack">
            <section className="card" aria-label="Members">
              <table className="table">
                <thead><tr><th>Name</th><th>Email</th><th>Role</th></tr></thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.userId} data-testid="member-row">
                      <td><strong>{m.name}</strong>{m.userId === me?.id && <span className="badge" style={{ marginLeft: 8 }}>You</span>}</td>
                      <td>{m.email}</td>
                      <td><span className="badge primary">{m.role}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            {canInvite && invitations.length > 0 && (
              <section className="card" aria-label="Pending invitations">
                <div className="card-pad" style={{ paddingBottom: 0 }}><div className="card-title">Pending invitations</div></div>
                {invitations.map((i) => (
                  <div key={i.id} className="list-row" data-testid="invitation-row">
                    <span style={{ flex: 1 }}>{i.email}</span>
                    <span className="badge">{i.role}</span>
                    <span className="small faint" suppressHydrationWarning>Expires {formatDate(new Date(i.expiresAt).getTime())}</span>
                    <button className="btn btn-ghost btn-sm" aria-label={`Withdraw invitation for ${i.email}`} onClick={() => setRevoking(i)}><LuTrash2 /></button>
                  </div>
                ))}
              </section>
            )}
          </div>
          {canInvite && (
            <section className="card card-pad stack" aria-label="Invite someone">
              <div className="card-title"><LuMailPlus /> Invite someone</div>
              <form className="stack" onSubmit={(e) => { e.preventDefault(); void invite(); }} noValidate>
                <div className="field"><label htmlFor="invite-email">Email</label><input id="invite-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
                <div className="field">
                  <label htmlFor="invite-role">Role</label>
                  <select id="invite-role" className="select" value={role} onChange={(e) => setRole(e.target.value as OrgRole)}>
                    {(["viewer", "member", "admin", "owner"] as OrgRole[]).filter((r) => r !== "owner" || org.role === "owner").map((r) => <option key={r} value={r}>{r}</option>)}
                  </select>
                  <span className="small faint">{ROLE_HELP[role]}</span>
                </div>
                {formError && <p className="error-text" role="alert" style={{ margin: 0 }}>{formError}</p>}
                <button className="btn btn-primary" type="submit">Create invitation link</button>
              </form>
              {link && (
                <div className="card card-pad" style={{ background: "var(--primary-50)", boxShadow: "none" }} data-testid="invite-link">
                  <div className="small" style={{ marginBottom: 6 }}>Send this link to <strong>{link.email}</strong>. It works once and expires in 7 days. You won&apos;t see it again.</div>
                  <input aria-label="Invitation link" className="input mono" readOnly value={link.url} onFocus={(e) => e.target.select()} />
                  <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void copy(link.url)}><LuCopy /> Copy link</button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
      {revoking && (
        <ConfirmDialog
          title="Withdraw this invitation?"
          body={`The link sent to ${revoking.email} will stop working.`}
          confirmLabel="Withdraw"
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={async () => {
            const res = await api("DELETE", `/api/v1/orgs/${orgId}/invitations/${revoking.id}`);
            setRevoking(null);
            if (res.ok) { toast("Invitation withdrawn"); void load(); } else toast(res.error.message, "error");
          }}
        />
      )}
    </>
  );
}
