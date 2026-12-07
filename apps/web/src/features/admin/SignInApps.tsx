"use client";

import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog, toast } from "@/components/ui";
import { api, type Me } from "@/lib/api";

interface AppRow { service: string; label: string; clientId: string | null; redirect: string; alsoRedirect?: string }

/** The apps this server has with Google, Slack, Linear and Notion. Customers sign in through them; only a super admin enters them. */
export function SignInApps({ me }: { me: Me }) {
  const [rows, setRows] = useState<AppRow[]>();
  const [available, setAvailable] = useState(true);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string>();
  const [removing, setRemoving] = useState<AppRow>();
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const mayChange = me.platformRole === "super_admin";

  const load = useCallback(() => {
    api<{ available: boolean; data: AppRow[] }>("/admin/oauth-apps").then((r) => { setRows(r.data); setAvailable(r.available); }, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const save = (service: string) => run(async () => {
    await api(`/admin/oauth-apps/${service}`, "PUT", { clientId: clientId.trim(), clientSecret: clientSecret.trim() });
    // The secret is not kept anywhere in the page once it is sent.
    setClientSecret("");
    setClientId("");
    setEditing(undefined);
    load();
    toast("Saved");
  });
  const remove = (row: AppRow) => run(async () => {
    setRemoving(undefined);
    await api(`/admin/oauth-apps/${row.service}`, "DELETE");
    load();
    toast("Removed");
  });

  if (!rows) return error ? <p className="error-text" role="alert">{error}</p> : <p className="muted small">Loading…</p>;
  return (
    <section className="stack" aria-label="Sign-in apps" data-testid="sign-in-apps">
      <p className="small muted" style={{ margin: 0 }}>
        Customers connect Gmail, Slack, Linear and Notion with a sign-in window. That needs one app of yours with each service. Create it there, register the address shown below as its redirect address, and enter its id and secret here. The secret is stored encrypted and never shown again. Nothing is kept in the server's environment.
      </p>
      {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      {!available && <p className="small muted" style={{ margin: 0 }}>The server cannot store secrets yet. Set BETTER_AUTH_SECRET.</p>}
      {rows.map((row) => (
        <div key={row.service} className="card card-pad stack" data-testid={`sign-in-app-${row.service}`}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <strong>{row.label}</strong>
            <span className="spacer" />
            <span className={row.clientId ? "badge success" : "badge"}>{row.clientId ? "Set up" : "Not set up"}</span>
          </div>
          <div className="small faint" style={{ overflowWrap: "anywhere" }}>Redirect address to register: <span className="mono">{row.redirect}</span></div>
          {row.alsoRedirect && <div className="small faint" style={{ overflowWrap: "anywhere" }}>And, so that people can sign in to Uswah with Google: <span className="mono">{row.alsoRedirect}</span></div>}
          {row.clientId && <div className="small">Client ID: <span className="mono">{row.clientId}</span></div>}
          {editing === row.service ? (
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(row.service); }}>
              <div className="field">
                <label htmlFor={`${row.service}-id`}>Client ID</label>
                <input id={`${row.service}-id`} className="input mono" autoComplete="off" value={clientId} onChange={(e) => setClientId(e.target.value)} />
              </div>
              <div className="field">
                <label htmlFor={`${row.service}-secret`}>Client secret</label>
                <input id={`${row.service}-secret`} className="input mono" type="password" autoComplete="off" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} />
              </div>
              <div className="row">
                <button className="btn btn-primary" type="submit" disabled={busy || !clientId.trim() || !clientSecret.trim()}>Save</button>
                <button className="btn btn-ghost" type="button" onClick={() => { setEditing(undefined); setClientId(""); setClientSecret(""); }}>Cancel</button>
              </div>
            </form>
          ) : mayChange ? (
            <div className="row">
              <button className="btn btn-secondary btn-sm" disabled={!available} onClick={() => { setEditing(row.service); setClientId(row.clientId ?? ""); }}>{row.clientId ? "Replace" : "Set up"}</button>
              {row.clientId && <button className="btn btn-ghost btn-sm" onClick={() => setRemoving(row)}>Remove</button>}
            </div>
          ) : <p className="small muted" style={{ margin: 0 }}>Only a super admin can change this.</p>}
        </div>
      ))}
      {removing && (
        <ConfirmDialog title={`Remove the ${removing.label} app?`} confirmLabel="Remove" danger onCancel={() => setRemoving(undefined)} onConfirm={() => void remove(removing)}
          body="Nobody can sign in through it until it is entered again. Gmail needs it to renew access, so connected Gmail accounts stop working until it is back." />
      )}
    </section>
  );
}
