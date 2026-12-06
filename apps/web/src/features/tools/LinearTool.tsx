"use client";

import { useEffect, useState } from "react";
import { SiLinear } from "react-icons/si";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { LinearAccess } from "./LinearAccess";
import { SignInButton, useSignInOutcome } from "./SignInWindow";
import { useLinear, type LinearTeam, type LinearState } from "./useLinear";

/** Choose which teams employees may use, from what Linear lists. */
function TeamPicker({ linear, onDone }: { linear: LinearState; onDone: () => void }) {
  const { url, connection, error, setError } = linear;
  const [available, setAvailable] = useState<LinearTeam[]>();
  const [picked, setPicked] = useState(new Set((connection?.teams ?? []).map((c) => c.id)));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ data: LinearTeam[] }>(`${url}/available-teams`).then((r) => setAvailable(r.data), (e: Error) => setError(e.message));
  }, [url, setError]);

  const toggle = (id: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const save = async () => {
    setBusy(true);
    try {
      await api(`${url}/teams`, "PUT", { teams: [...picked] });
      toast("Teams saved");
      linear.reload();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="stack" data-testid="linear-picker">
      <strong className="small">Teams employees may use</strong>
      {!available && !error && <p className="small muted">Loading teams…</p>}
      {available?.length === 0 && <p className="small muted">This key cannot see any team yet. Ask a Linear admin to add you to a team, then come back.</p>}
      {available?.map((c) => (
        <label key={c.id} className="row small">
          <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={c.key} />
          <strong>{c.key}</strong> {c.name}
        </label>
      ))}
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={busy || !available} onClick={save}>Save teams</button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** The project's Linear: a personal API key pasted once, the teams employees may use, and who may read issues or draft them. */
export function LinearTool() {
  const state = useAppState();
  const linear = useLinear();
  const { url, connection, canChange, error, setError, reload } = linear;
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [checked, setChecked] = useState<{ ok: boolean; message: string }>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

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
  const connect = () => run(async () => {
    await api(`${url}/key`, "PUT", { key: key.trim() });
    // The key is not kept anywhere in the page once it is sent.
    setKey("");
    setReplacing(false);
    setChecked(undefined);
    reload();
    toast("Linear connected");
  });
  const check = () => run(async () => {
    setChecked(await api<{ ok: boolean; message: string }>(`${url}/check`, "POST"));
    reload();
  });
  const disconnect = () => run(async () => {
    setConfirm(false);
    await api(url, "DELETE");
    setPicking(false);
    setChecked(undefined);
    reload();
    toast("Linear disconnected");
  });

  const connected = connection?.connected;
  const people = state.employees.filter((e) => e.status !== "fired");
  const choosing = !!connected && canChange && (picking || connection!.teams.length === 0);
  const signedIn = useSignInOutcome("linear", "Linear");
  const manual = (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <ol className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
        <li>In Linear, open Settings, then Security & access, and create a personal API key. Issues are created as the person who owns the key, so a shared account for Uswah is best.</li>
        <li>Copy the key (it starts with lin_api_) and paste it here.</li>
        <li>Then choose the teams employees may use.</li>
      </ol>
      <div className="field">
        <label htmlFor="linear-key">Personal API key</label>
        <input id="linear-key" className="input mono" type="password" autoComplete="off" placeholder="lin_api_…" value={key} onChange={(e) => setKey(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy || !key.trim()}><SiLinear aria-hidden /> Connect Linear</button>
        {replacing && <button className="btn btn-ghost" type="button" onClick={() => { setReplacing(false); setKey(""); }}>Cancel</button>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>The key is stored encrypted and is never shown again.</p>
    </form>
  );
  // With sign-in set up on the server, the window is the main way and pasting a token is the second.
  const form = connection?.signIn ? (
    <div className="stack">
      <SignInButton url={url} label="Linear" icon={<SiLinear aria-hidden />} busy={busy} run={run} />
      <details><summary className="small muted" style={{ cursor: "pointer" }}>Or paste a token instead</summary><div style={{ marginTop: 12 }}>{manual}</div></details>
    </div>
  ) : manual;

  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid="linear-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <SiLinear size={22} aria-hidden />
          <strong>Linear</strong>
          <span className="spacer" />
          {connection && (
            <span className={connection.status === "revoked" ? "badge danger" : connected ? "badge success" : "badge"}>
              {connection.status === "revoked" ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
            </span>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>One connection for the project. Admins choose the teams and which employees may use them. An issue is created only after an admin or owner approves it.</p>
        {signedIn && <p className={signedIn.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{signedIn.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}

        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>This server cannot store secrets yet, so Linear cannot be connected. Ask the platform admin.</p>}
        {connection?.available && !connected && (canChange ? form : <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect Linear.</p>)}

        {connection && connected && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Workspace <strong>{connection.workspaceName}</strong> · key of {connection.userName} · connected {formatDate(Date.parse(connection.connectedAt!))}
              {connection.checkedAt && ` · last checked ${formatDateTime(Date.parse(connection.checkedAt))}`}
            </div>
            {!choosing && connection.teams.map((c) => (
              <div key={c.id} className="list-row" data-testid={`linear-team-${c.key}`}>
                <strong>{c.key}</strong> {c.name}
              </div>
            ))}
            {choosing && <TeamPicker linear={linear} onDone={() => setPicking(false)} />}
            {replacing && canChange && form}
            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                {!choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change teams</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => setReplacing(true)}>Replace key</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
        {confirm && (
          <ConfirmDialog title="Disconnect Linear?" confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
            body="Uswah forgets the key and removes Linear from every employee. Issues already created stay in Linear. To revoke the key itself, delete it in Linear under Settings, Security & access." />
        )}
      </div>

      {connected && connection!.teams.length > 0 && (
        <>
          <h2 className="overline" style={{ margin: "12px 0 0" }}>Employee access to Linear</h2>
          {people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
            <div className="tool-grid">{people.map((e) => <LinearAccess key={e.id} employee={e} linear={linear} />)}</div>
          )}
        </>
      )}
    </div>
  );
}
