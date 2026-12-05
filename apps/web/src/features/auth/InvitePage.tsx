"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { LuMailCheck, LuSparkles } from "react-icons/lu";
import { api, ApiError, type Me, type OrgRole } from "@/lib/api";
import { signOut } from "@/lib/auth";
import { routes } from "@/lib/routes";

interface Invitation {
  /** null: accepting creates a new organization, which the person names. */
  organization: { name: string } | null;
  email: string;
  role: OrgRole;
  expiresAt: string;
  accountExists: boolean;
}

type State =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "ready"; invitation: Invitation; me: Me | null };

const ROLE_TEXT: Record<OrgRole, string> = { owner: "an owner", admin: "an admin", member: "a member", viewer: "a viewer" };

export function InvitePage({ token }: { token: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [orgName, setOrgName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [invitation, me] = await Promise.allSettled([api<Invitation>(`/invitations/${token}`), api<Me>("/me")]);
      if (cancelled) return;
      if (invitation.status === "rejected") {
        const error = invitation.reason as Error;
        const message = error instanceof ApiError && error.status === 404 ? "This invitation link is not valid. Check that you copied the whole link." : error.message;
        setState({ kind: "error", message });
      } else {
        setState({ kind: "ready", invitation: invitation.value, me: me.status === "fulfilled" ? me.value : null });
      }
    })();
    return () => { cancelled = true; };
  }, [token]);

  const accept = async (body: object) => {
    setBusy(true);
    setError("");
    try {
      const joined = await api<{ organization: { id: string } }>(`/invitations/${token}/accept`, "POST", body);
      // The start page opens that organization's project, or asks the new owner to create the first one.
      router.push(`/start?org=${joined.organization.id}`);
    } catch (e) {
      setBusy(false);
      setError(e instanceof ApiError && e.code === "validation_failed" ? "Check what you entered." : (e as Error).message);
    }
  };

  /** The organization name, when this invitation creates one; false if it is missing. */
  const organization = (creates: boolean) => {
    if (!creates) return {};
    if (!orgName.trim()) return setError("Name your organization."), false;
    return { organizationName: orgName.trim() };
  };
  const createAccount = (creates: boolean) => {
    if (!name.trim()) return setError("Enter your name.");
    if (password.length < 12) return setError("Use at least 12 characters for your password.");
    if (password !== confirm) return setError("The passwords don't match.");
    const named = organization(creates);
    if (named) void accept({ name: name.trim(), password, ...named });
  };

  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        <div className="row" style={{ marginBottom: 22 }}>
          <span className="brand-logo"><LuSparkles size={20} /></span>
          <span className="brand-name">Uswah</span>
        </div>
        {state.kind === "loading" && <p className="muted">Checking your invitation…</p>}
        {state.kind === "error" && (
          <>
            <h1 style={{ margin: "0 0 8px", fontSize: 24, color: "var(--text-strong)" }}>Invitation not available</h1>
            <p className="error-text" role="alert">{state.message}</p>
            <p className="muted small">Ask the person who invited you to send a new link.</p>
            <Link className="btn btn-secondary" href={routes.login()}>Go to sign in</Link>
          </>
        )}
        {state.kind === "ready" && (() => {
          const { invitation, me } = state;
          const signedInAsInvitee = me && me.email.toLowerCase() === invitation.email.toLowerCase();
          const creates = !invitation.organization;
          const orgField = creates && (
            <div className="field"><label htmlFor="invite-org">Organization name</label><input id="invite-org" className="input" maxLength={100} value={orgName} onChange={(e) => setOrgName(e.target.value)} /></div>
          );
          return (
            <>
              <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>{invitation.organization ? `Join ${invitation.organization.name}` : "Create your organization"}</h1>
              <p className="muted" style={{ marginTop: 0 }}>
                {creates ? "You will be its owner." : <>You&apos;re invited as {ROLE_TEXT[invitation.role]}.</>} This invitation is for <strong>{invitation.email}</strong>.
              </p>
              {me && !signedInAsInvitee ? (
                <div className="stack">
                  <p role="alert" className="error-text" style={{ margin: 0 }}>You&apos;re signed in as {me.email}. Sign out to accept this invitation.</p>
                  <button className="btn btn-secondary" onClick={async () => { await signOut(); location.reload(); }}>Sign out</button>
                </div>
              ) : signedInAsInvitee ? (
                <div className="stack">
                  {orgField}
                  {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
                  <button className="btn btn-primary" disabled={busy} onClick={() => { const named = organization(creates); if (named) void accept(named); }}><LuMailCheck /> Accept invitation</button>
                </div>
              ) : invitation.accountExists ? (
                <div className="stack">
                  <p className="small muted" style={{ margin: 0 }}>You already have an account. Sign in to accept.</p>
                  <Link className="btn btn-primary" href={routes.login(routes.invite(token))}>Sign in to accept</Link>
                </div>
              ) : (
                <form className="stack" onSubmit={(e) => { e.preventDefault(); createAccount(creates); }} noValidate>
                  {orgField}
                  <div className="field"><label htmlFor="invite-name">Your name</label><input id="invite-name" className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
                  <div className="field"><label htmlFor="invite-password">Choose a password</label><input id="invite-password" className="input" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /><span className="small faint">At least 12 characters.</span></div>
                  <div className="field"><label htmlFor="invite-confirm">Repeat password</label><input id="invite-confirm" className="input" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
                  {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
                  <button className="btn btn-primary" type="submit" disabled={busy}>{creates ? "Create account and organization" : "Create account and join"}</button>
                </form>
              )}
            </>
          );
        })()}
      </div>
    </div>
  );
}
