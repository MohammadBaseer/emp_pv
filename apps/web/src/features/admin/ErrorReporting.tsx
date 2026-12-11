"use client";

import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog, toast } from "@/components/ui";
import { api, type Me } from "@/lib/api";

/** Where the server sends its errors: a Sentry project, entered by a super admin. */
export function ErrorReporting({ me }: { me: Me }) {
  const [state, setState] = useState<{ available: boolean; host: string | null }>();
  const [dsn, setDsn] = useState("");
  const [editing, setEditing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const mayChange = me.platformRole === "super_admin";

  const load = useCallback(() => {
    api<{ available: boolean; host: string | null }>("/admin/error-reporting").then(setState, (e: Error) => setNotice({ ok: false, text: e.message }));
  }, []);
  useEffect(load, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await work();
    } catch (e) {
      setNotice({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const save = () => run(async () => {
    await api("/admin/error-reporting", "PUT", { dsn: dsn.trim() });
    // The address is not kept in the page once it is sent.
    setDsn("");
    setEditing(false);
    load();
    toast("Saved");
  });
  const test = () => run(async () => {
    const r = await api<{ ok: boolean; message: string }>("/admin/error-reporting/test", "POST");
    setNotice({ ok: r.ok, text: r.message });
  });
  const remove = () => run(async () => {
    setRemoving(false);
    await api("/admin/error-reporting", "DELETE");
    load();
    toast("Removed");
  });

  if (!state) return notice ? <p className="error-text" role="alert">{notice.text}</p> : <p className="muted small">Loading…</p>;
  return (
    <section className="stack" aria-label="Error reporting" data-testid="error-reporting">
      <p className="small muted" style={{ margin: 0 }}>
        Errors of the server and of people&apos;s pages are sent to your Sentry project, which emails you about new ones. Tokens, passwords and email addresses are taken out before anything is sent. Create a project on sentry.io (platform Node.js), copy its DSN and paste it here.
      </p>
      {!state.available && <p className="small muted" style={{ margin: 0 }}>The server cannot store secrets yet. Set BETTER_AUTH_SECRET.</p>}
      <div className="card card-pad stack">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <strong>Sentry</strong>
          <span className="spacer" />
          <span className={state.host ? "badge success" : "badge"}>{state.host ? "Set up" : "Not set up"}</span>
        </div>
        {state.host && <div className="small">Errors go to <span className="mono">{state.host}</span></div>}
        {notice && <p className={notice.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{notice.text}</p>}
        {editing ? (
          <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <div className="field">
              <label htmlFor="sentry-dsn">DSN</label>
              <input id="sentry-dsn" className="input mono" type="password" autoComplete="off" placeholder="https://…@….ingest.sentry.io/…" value={dsn} onChange={(e) => setDsn(e.target.value)} />
            </div>
            <div className="row">
              <button className="btn btn-primary" type="submit" disabled={busy || !dsn.trim()}>Save</button>
              <button className="btn btn-ghost" type="button" onClick={() => { setEditing(false); setDsn(""); }}>Cancel</button>
            </div>
          </form>
        ) : mayChange ? (
          <div className="row">
            <button className="btn btn-secondary btn-sm" disabled={!state.available || busy} onClick={() => setEditing(true)}>{state.host ? "Replace" : "Set up"}</button>
            {state.host && <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void test()}>Send a test error</button>}
            {state.host && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => setRemoving(true)}>Remove</button>}
          </div>
        ) : <p className="small muted" style={{ margin: 0 }}>Only a super admin can change this.</p>}
      </div>
      {removing && <ConfirmDialog title="Stop reporting errors?" confirmLabel="Remove" danger onCancel={() => setRemoving(false)} onConfirm={() => void remove()} body="Errors are then only written to the server's own log." />}
    </section>
  );
}
