"use client";

import { useEffect, useState } from "react";
import { SiGmail } from "react-icons/si";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { GmailAccess } from "./GmailAccess";
import { useGmail } from "./useGmail";

/** What the API's callback reports after the visit to Google. */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Gmail connected." },
  cancelled: { ok: false, text: "The sign-in was cancelled on Google. Nothing changed." },
  scopes: { ok: false, text: "Both permissions (read and send email) must be allowed. Please try again and leave both ticked." },
  error: { ok: false, text: "Google did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
};

/** The project's Gmail: signed in with Google once, a search that limits what employees may read, and who may read or draft emails. */
export function GmailTool() {
  const state = useAppState();
  const gmail = useGmail();
  const { url, connection, canChange, error, setError, reload } = gmail;
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();
  const [checked, setChecked] = useState<{ ok: boolean; message: string }>();
  const [query, setQuery] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const result = OUTCOMES[new URLSearchParams(window.location.search).get("gmail") ?? ""];
    if (!result) return;
    window.history.replaceState(null, "", window.location.pathname);
    setOutcome(result);
  }, []);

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
  /** Signing in and allowing access happen on Google. */
  const signIn = () => run(async () => {
    window.location.assign((await api<{ url: string }>(`${url}/authorize`, "POST")).url);
  });
  const saveQuery = () => run(async () => {
    await api(`${url}/query`, "PUT", { query: (query ?? "").trim() });
    setQuery(undefined);
    reload();
    toast("Search saved");
  });
  const check = () => run(async () => {
    setChecked(await api<{ ok: boolean; message: string }>(`${url}/check`, "POST"));
    reload();
  });
  const disconnect = () => run(async () => {
    setConfirm(false);
    await api(url, "DELETE");
    setChecked(undefined);
    setOutcome(undefined);
    reload();
    toast("Gmail disconnected");
  });

  const connected = connection?.connected;
  const people = state.employees.filter((e) => e.status !== "fired");

  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid="gmail-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <SiGmail size={22} aria-hidden />
          <strong>Gmail</strong>
          <span className="spacer" />
          {connection && (
            <span className={connection.status === "revoked" ? "badge danger" : connected ? "badge success" : "badge"}>
              {connection.status === "revoked" ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
            </span>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>One Gmail account for the project. Admins choose which emails employees may read and which employees may draft emails. An email is sent only after an admin or owner approves it.</p>
        {outcome && <p className={outcome.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{outcome.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}

        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>Google sign-in is not set up on this server yet, so Gmail cannot be connected. Ask the platform admin to add the Google client settings.</p>}
        {connection?.available && !connected && (canChange ? (
          <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>You sign in with the Google account whose mail employees will use, and allow reading and sending email. Emails are sent from that account, so a shared account made for Uswah is best.</p>
            <div className="row"><button className="btn btn-primary" disabled={busy} onClick={signIn}><SiGmail aria-hidden /> Connect with Google</button></div>
          </div>
        ) : <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect Gmail.</p>)}

        {connection && connected && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Account <strong>{connection.email}</strong> · connected {formatDate(Date.parse(connection.connectedAt!))}
              {connection.checkedAt && ` · last checked ${formatDateTime(Date.parse(connection.checkedAt))}`}
            </div>
            <div className="field">
              <label htmlFor="gmail-query">Emails employees may read (a Gmail search)</label>
              <div className="row">
                <input id="gmail-query" className="input mono" style={{ flex: 1 }} value={query ?? connection.readQuery ?? ""} disabled={!canChange}
                  onChange={(e) => setQuery(e.target.value)} placeholder="in:inbox newer_than:7d" />
                {canChange && <button className="btn btn-secondary btn-sm" disabled={busy || query === undefined || !query.trim()} onClick={saveQuery}>Save search</button>}
              </div>
              <p className="small faint" style={{ margin: 0 }}>For example label:support newer_than:7d. Employees see the 10 newest matching emails.</p>
            </div>
            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={signIn}>Reconnect</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
        {confirm && (
          <ConfirmDialog title="Disconnect Gmail?" confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
            body="Uswah forgets the connection, tells Google to cancel it, and removes Gmail from every employee. Emails already sent stay sent." />
        )}
      </div>

      {connected && (
        <>
          <h2 className="overline" style={{ margin: "12px 0 0" }}>Employee access to Gmail</h2>
          {people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
            <div className="tool-grid">{people.map((e) => <GmailAccess key={e.id} employee={e} gmail={gmail} />)}</div>
          )}
        </>
      )}
    </div>
  );
}
