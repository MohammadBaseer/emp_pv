"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LuArrowLeft, LuBuilding2, LuCopy, LuShieldCheck } from "react-icons/lu";
import { ConfirmDialog, EmptyState, PageHeader, Toaster, toast } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { api, ApiError, slugify, type Me } from "@/lib/api";
import { AuditLog } from "./AuditLog";
import { Invitations } from "./Invitations";
import { PlatformAdmins } from "./PlatformAdmins";
import { Users } from "./Users";

const TABS = {
  customers: { label: "Customers", subtitle: "Create an organization for a new customer and send its owner the invitation link." },
  invitations: { label: "Invitations", subtitle: "Invite someone by email. They create and name their own organization." },
  users: { label: "Users", subtitle: "Everyone with an account. Disabling signs a person out and blocks sign-in; nothing is deleted." },
  admins: { label: "Platform admins", subtitle: "The people who help you run the platform. This gives no access to customers' work." },
  log: { label: "Audit log", subtitle: "What platform admins did. Entries cannot be edited or deleted." },
};
type Tab = keyof typeof TABS;

interface Org { id: string; name: string; slug: string; plan: string; createdAt: string; members: number; pendingInvitations: number; status: string; suspensionReason: string | null }

/** Platform administration: customer organizations, platform admins and the audit log. */
export function AdminPage() {
  const [me, setMe] = useState<Me | null | "error">(null);
  const [tab, setTab] = useState<Tab>("customers");
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [ownerEmail, setOwnerEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState<Org>();
  const [reason, setReason] = useState("");
  const [created, setCreated] = useState<{ name: string; email: string; url: string; emailed: boolean } | null>(null);

  const load = useCallback(async () => {
    try {
      setOrgs((await api<{ data: Org[] }>("/admin/organizations")).data);
    } catch {
      // The list keeps its last state; creating still reports its own errors.
    }
  }, []);

  useEffect(() => {
    api<Me>("/me").then(
      (me) => {
        setMe(me);
        if (me.isPlatformAdmin) void load();
      },
      () => setMe("error"),
    );
  }, [load]);

  const submit = async () => {
    if (!name.trim()) return setError("Enter the customer's organization name.");
    if (!slug) return setError("Enter a short web name (letters, numbers and dashes).");
    if (!/^\S+@\S+\.\S+$/.test(ownerEmail.trim())) return setError("Enter the owner's email address.");
    setBusy(true);
    setError("");
    try {
      const r = await api<{ name: string; invitation: { email: string; url: string; emailed: boolean } }>("/admin/organizations", "POST", { name: name.trim(), slug, ownerEmail: ownerEmail.trim() });
      setCreated({ name: r.name, email: r.invitation.email, url: r.invitation.url, emailed: r.invitation.emailed });
    } catch (e) {
      return setError(e instanceof ApiError && e.status === 409 ? "That web name is taken. Choose another." : (e as Error).message);
    } finally {
      setBusy(false);
    }
    setName(""); setSlug(""); setSlugEdited(false); setOwnerEmail("");
    void load();
  };

  const changeStatus = async (org: Org) => {
    const suspend = org.status === "active";
    setChanging(undefined);
    try {
      await api(`/admin/organizations/${org.id}/${suspend ? "suspend" : "reactivate"}`, "POST", suspend && reason.trim() ? { reason: reason.trim() } : {});
      toast(suspend ? `${org.name} is suspended` : `${org.name} is active again`);
      void load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  if (me === null) return <div className="auth-wrap"><p className="muted">Loading…</p></div>;
  if (me === "error" || !me.isPlatformAdmin) {
    return <div className="auth-wrap"><div className="card card-pad auth-card" style={{ textAlign: "center" }}><h1 style={{ marginTop: 0 }}>Page not found</h1><Link className="btn btn-primary" href="/">Go to your team</Link></div></div>;
  }

  return (
    <div className="content" style={{ margin: "0 auto" }}>
      <Link href="/" className="btn btn-secondary" style={{ marginBottom: 24 }}><LuArrowLeft /> Back to the app</Link>
      <PageHeader crumb="Platform admin" title={TABS[tab].label} subtitle={TABS[tab].subtitle} />
      <div className="tabs" role="tablist" aria-label="Platform sections">
        {(Object.keys(TABS) as Tab[]).map((key) => (
          <button key={key} className="tab" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{TABS[key].label}</button>
        ))}
      </div>
      {tab === "invitations" && <Invitations />}
      {tab === "users" && <Users me={me} />}
      {tab === "admins" && <PlatformAdmins me={me} />}
      {tab === "log" && <AuditLog />}
      {tab === "customers" && <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 380px", alignItems: "start" }}>
        <section className="card" aria-label="Organizations">
          {orgs.length === 0 ? <EmptyState icon={<LuBuilding2 />} title="No customers yet" body="Create the first organization on the right." /> : (
            <table className="table">
              <thead><tr><th>Organization</th><th>Plan</th><th>Members</th><th>Pending invites</th><th>Created</th><th>Status</th></tr></thead>
              <tbody>
                {orgs.map((o) => (
                  <tr key={o.id} data-testid="org-row">
                    <td><strong>{o.name}</strong><div className="small faint">{o.slug}</div></td>
                    <td><span className="badge">{o.plan}</span></td>
                    <td>{o.members}</td>
                    <td>{o.pendingInvitations}</td>
                    <td className="small" suppressHydrationWarning>{formatDate(new Date(o.createdAt).getTime())}</td>
                    <td>
                      {o.status !== "active" && <div><span className="badge" title={o.suspensionReason ?? undefined}>Suspended</span></div>}
                      <button className="btn btn-ghost btn-sm" aria-label={`${o.status === "active" ? "Suspend" : "Reactivate"} ${o.name}`} onClick={() => { setReason(""); setChanging(o); }}>
                        {o.status === "active" ? "Suspend" : "Reactivate"}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
        <section className="card card-pad stack" aria-label="New customer">
          <div className="card-title"><LuShieldCheck /> New customer</div>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate>
            <div className="field"><label htmlFor="org-name">Organization name</label>
              <input id="org-name" className="input" value={name} onChange={(e) => { setName(e.target.value); if (!slugEdited) setSlug(slugify(e.target.value)); }} /></div>
            <div className="field"><label htmlFor="org-slug">Web name</label>
              <input id="org-slug" className="input mono" value={slug} onChange={(e) => { setSlug(slugify(e.target.value)); setSlugEdited(true); }} /></div>
            <div className="field"><label htmlFor="owner-email">Owner&apos;s email</label>
              <input id="owner-email" className="input" type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} /></div>
            {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
            <button className="btn btn-primary" type="submit" disabled={busy}>Create organization and invite owner</button>
          </form>
          {created && (
            <div className="card card-pad" style={{ background: "var(--primary-50)", boxShadow: "none" }} data-testid="owner-invite-link">
              <div className="small" style={{ marginBottom: 6 }}><strong>{created.name}</strong> is ready. {created.emailed ? <>Emailed to <strong>{created.email}</strong>. You can also send the link yourself.</> : <>Send this link to <strong>{created.email}</strong>.</>} It works once and expires in 7 days.</div>
              <input aria-label="Owner invitation link" className="input mono" readOnly value={created.url} onFocus={(e) => e.target.select()} />
              <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void navigator.clipboard.writeText(created.url).then(() => toast("Link copied"), () => toast("Copy failed", "error"))}><LuCopy /> Copy link</button>
            </div>
          )}
        </section>
      </div>}
      {changing && (
        <ConfirmDialog
          title={`${changing.status === "active" ? "Suspend" : "Reactivate"} ${changing.name}?`}
          body={changing.status === "active" ? "Its members can still sign in and look, but nothing can be changed. Working AI runs are cancelled. No data is deleted." : "Its members can work again."}
          confirmLabel={changing.status === "active" ? "Suspend" : "Reactivate"}
          danger={changing.status === "active"}
          onCancel={() => setChanging(undefined)}
          onConfirm={() => void changeStatus(changing)}
        >
          {changing.status === "active" && (
            <div className="field"><label htmlFor="suspend-reason">Reason (only platform admins see it)</label><input id="suspend-reason" className="input" maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          )}
        </ConfirmDialog>
      )}
      <Toaster />
    </div>
  );
}
