"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { LuCopy, LuLogOut, LuMailPlus, LuTrash2, LuUsers } from "react-icons/lu";
import { ConfirmDialog, EmptyState, PageHeader, toast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { api, ROLE_RANK, type Me, type OrgRole } from "@/lib/api";
import { useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";

interface Member { userId: string; name: string; email: string; role: OrgRole }
interface Invitation { id: string; email: string; role: OrgRole; expiresAt: string }

const ROLE_HELP: Record<OrgRole, string> = {
  owner: "Everything, including billing and deleting the organization",
  admin: "Manage members, projects, employees and tools",
  member: "Work with AI employees and tasks",
  viewer: "Read-only",
};

/** People in the current project's organization (real data from the API). */
export function MembersPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const router = useRouter();
  // The organization that owns the open project (real workspaces only).
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const [me, setMe] = useState<Me | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loadError, setLoadError] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<OrgRole>("member");
  const [formError, setFormError] = useState("");
  const [link, setLink] = useState<{ email: string; url: string; emailed?: boolean } | null>(null);
  const [revoking, setRevoking] = useState<Invitation | null>(null);
  const [removing, setRemoving] = useState<Member | null>(null);

  useEffect(() => {
    if (isDemo(projectId)) return;
    api<Me>("/me").then(setMe, (e: Error) => setLoadError(e.message));
  }, [projectId]);

  const org = me?.organizations.find((o) => o.id === orgId);
  const canInvite = !!org && ROLE_RANK[org.role] >= ROLE_RANK.admin;
  // Admins manage everyone except owners; the API checks this again.
  const manages = (m: Member) => canInvite && (org.role === "owner" || m.role !== "owner");
  const roleChoices = (["viewer", "member", "admin", "owner"] as OrgRole[]).filter((r) => r !== "owner" || org?.role === "owner");

  const load = useCallback(async () => {
    if (!orgId || !org) return;
    try {
      setMembers((await api<{ data: Member[] }>(`/orgs/${orgId}/members`)).data);
      setInvitations(canInvite ? (await api<{ data: Invitation[] }>(`/orgs/${orgId}/invitations`)).data : []);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [orgId, org, canInvite]);

  useEffect(() => { void load(); }, [load]);

  const invite = async () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setFormError("Enter a valid email address.");
    setFormError("");
    try {
      const res = await api<{ email: string; url: string }>(`/orgs/${orgId}/invitations`, "POST", { email: email.trim(), role });
      setLink({ email: res.email, url: res.url });
    } catch (e) {
      return setFormError((e as Error).message);
    }
    setEmail("");
    void load();
  };

  const changeRole = async (m: Member, next: OrgRole) => {
    try {
      await api(`/orgs/${orgId}/members/${m.userId}`, "PATCH", { role: next });
      toast(`${m.name} is now ${next}`);
      // Your own role decides what this page offers.
      if (m.userId === me?.id) setMe(await api<Me>("/me"));
      else void load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const remove = async (m: Member) => {
    setRemoving(null);
    try {
      await api(`/orgs/${orgId}/members/${m.userId}`, "DELETE");
      if (m.userId === me?.id) return router.replace("/start");
      toast(`${m.name} was removed`);
      void load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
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
      {isDemo(projectId) && (
        <div className="card"><EmptyState icon={<LuUsers />} title="Members belong to a real workspace" body="The demo project has no organization. Open your own workspace to see and invite members." action={<Link className="btn btn-primary" href="/start">Go to your workspace</Link>} /></div>
      )}
      {org && (
        <div className="grid" style={{ gridTemplateColumns: canInvite ? "minmax(0, 1fr) 380px" : "1fr", alignItems: "start" }}>
          <div className="stack">
            <section className="card" aria-label="Members">
              <table className="table">
                <thead><tr><th>Name</th><th>Email</th><th>Role</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.userId} data-testid="member-row">
                      <td><strong>{m.name}</strong>{m.userId === me?.id && <span className="badge" style={{ marginLeft: 8 }}>You</span>}</td>
                      <td>{m.email}</td>
                      <td>
                        {manages(m)
                          ? <select className="select" aria-label={`Role of ${m.name}`} value={m.role} onChange={(e) => void changeRole(m, e.target.value as OrgRole)}>{roleChoices.map((r) => <option key={r} value={r}>{r}</option>)}</select>
                          : <span className="badge primary">{m.role}</span>}
                      </td>
                      <td style={{ textAlign: "right" }}>
                        {m.userId === me?.id
                          ? <button className="btn btn-ghost btn-sm" onClick={() => setRemoving(m)}><LuLogOut /> Leave</button>
                          : manages(m) && <button className="btn btn-ghost btn-sm" aria-label={`Remove ${m.name}`} onClick={() => setRemoving(m)}><LuTrash2 /></button>}
                      </td>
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
                  <div className="small" style={{ marginBottom: 6 }}>{link.emailed ? <>Emailed to <strong>{link.email}</strong>. You can also send the link yourself.</> : <>Send this link to <strong>{link.email}</strong>.</>} It works once and expires in 7 days. You won&apos;t see it again.</div>
                  <input aria-label="Invitation link" className="input mono" readOnly value={link.url} onFocus={(e) => e.target.select()} />
                  <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void copy(link.url)}><LuCopy /> Copy link</button>
                </div>
              )}
            </section>
          )}
        </div>
      )}
      {removing && (
        <ConfirmDialog
          title={removing.userId === me?.id ? `Leave ${org?.name}?` : `Remove ${removing.name}?`}
          body={removing.userId === me?.id ? "You lose access at once. Someone has to invite you to come back." : "They lose access at once. Their tasks become unassigned."}
          confirmLabel={removing.userId === me?.id ? "Leave" : "Remove"}
          danger
          onCancel={() => setRemoving(null)}
          onConfirm={() => void remove(removing)}
        />
      )}
      {revoking && (
        <ConfirmDialog
          title="Withdraw this invitation?"
          body={`The link sent to ${revoking.email} will stop working.`}
          confirmLabel="Withdraw"
          danger
          onCancel={() => setRevoking(null)}
          onConfirm={async () => {
            setRevoking(null);
            try {
              await api(`/orgs/${orgId}/invitations/${revoking.id}`, "DELETE");
              toast("Invitation withdrawn");
              void load();
            } catch (e) {
              toast((e as Error).message, "error");
            }
          }}
        />
      )}
    </>
  );
}
