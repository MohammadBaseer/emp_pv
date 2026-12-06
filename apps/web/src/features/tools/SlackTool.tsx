"use client";

import { useEffect, useState } from "react";
import { FaSlack } from "react-icons/fa";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { SlackAccess } from "./SlackAccess";
import { SignInButton, useSignInOutcome } from "./SignInWindow";
import { useSlack, type SlackChannel, type SlackState } from "./useSlack";

/** Choose which channels employees may use, from what Slack lists. */
function ChannelPicker({ slack, onDone }: { slack: SlackState; onDone: () => void }) {
  const { url, connection, error, setError } = slack;
  const [available, setAvailable] = useState<SlackChannel[]>();
  const [picked, setPicked] = useState(new Set((connection?.channels ?? []).map((c) => c.id)));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ data: SlackChannel[] }>(`${url}/available-channels`).then((r) => setAvailable(r.data), (e: Error) => setError(e.message));
  }, [url, setError]);

  const toggle = (id: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const save = async () => {
    setBusy(true);
    try {
      await api(`${url}/channels`, "PUT", { channels: [...picked] });
      toast("Channels saved");
      slack.reload();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="stack" data-testid="slack-picker">
      <strong className="small">Channels employees may use</strong>
      {!available && !error && <p className="small muted">Loading channels…</p>}
      {available?.length === 0 && <p className="small muted">The Slack app cannot see any channel yet. Invite it to a channel with /invite, then come back.</p>}
      {available?.map((c) => (
        <label key={c.id} className="row small">
          <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={`#${c.name}`} />
          #{c.name} {c.private && <span className="badge">Private</span>}
        </label>
      ))}
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={busy || !available} onClick={save}>Save channels</button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** The project's Slack: a bot token pasted once, the channels employees may use, and who may read or draft messages. */
export function SlackTool() {
  const state = useAppState();
  const slack = useSlack();
  const { url, connection, canChange, error, setError, reload } = slack;
  const [token, setToken] = useState("");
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
    await api(`${url}/token`, "PUT", { token: token.trim() });
    // The token is not kept anywhere in the page once it is sent.
    setToken("");
    setReplacing(false);
    setChecked(undefined);
    reload();
    toast("Slack connected");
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
    toast("Slack disconnected");
  });

  const connected = connection?.connected;
  const people = state.employees.filter((e) => e.status !== "fired");
  const choosing = !!connected && canChange && (picking || connection!.channels.length === 0);
  const signedIn = useSignInOutcome("slack", "Slack");
  const manual = (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <ol className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
        <li>Create an app at api.slack.com/apps and add the bot permissions chat:write, channels:read, groups:read, channels:history and groups:history.</li>
        <li>Install it to your workspace, then copy the Bot User OAuth Token (it starts with xoxb-).</li>
        <li>Invite the app to each channel you want to use: type /invite and the app's name there.</li>
      </ol>
      <div className="field">
        <label htmlFor="slack-token">Bot User OAuth Token</label>
        <input id="slack-token" className="input mono" type="password" autoComplete="off" placeholder="xoxb-…" value={token} onChange={(e) => setToken(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy || !token.trim()}><FaSlack aria-hidden /> Connect Slack</button>
        {replacing && <button className="btn btn-ghost" type="button" onClick={() => { setReplacing(false); setToken(""); }}>Cancel</button>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>The token is stored encrypted and is never shown again.</p>
    </form>
  );
  // With sign-in set up on the server, the window is the main way and pasting a token is the second.
  const form = connection?.signIn ? (
    <div className="stack">
      <SignInButton url={url} label="Slack" icon={<FaSlack aria-hidden />} busy={busy} run={run} />
      <details><summary className="small muted" style={{ cursor: "pointer" }}>Or paste a token instead</summary><div style={{ marginTop: 12 }}>{manual}</div></details>
    </div>
  ) : manual;

  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid="slack-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <FaSlack size={22} aria-hidden />
          <strong>Slack</strong>
          <span className="spacer" />
          {connection && (
            <span className={connection.status === "revoked" ? "badge danger" : connected ? "badge success" : "badge"}>
              {connection.status === "revoked" ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
            </span>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>One connection for the project. Admins choose the channels and which employees may use them. A message is posted only after an admin or owner approves it.</p>
        {signedIn && <p className={signedIn.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{signedIn.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}

        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>This server cannot store secrets yet, so Slack cannot be connected. Ask the platform admin.</p>}
        {connection?.available && !connected && (canChange ? form : <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect Slack.</p>)}

        {connection && connected && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Workspace <strong>{connection.teamName}</strong> · connected {formatDate(Date.parse(connection.connectedAt!))}
              {connection.checkedAt && ` · last checked ${formatDateTime(Date.parse(connection.checkedAt))}`}
            </div>
            {!choosing && connection.channels.map((c) => (
              <div key={c.id} className="list-row" data-testid={`slack-channel-${c.name}`}>
                <strong>#{c.name}</strong> {c.private && <span className="badge">Private</span>}
              </div>
            ))}
            {choosing && <ChannelPicker slack={slack} onDone={() => setPicking(false)} />}
            {replacing && canChange && form}
            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                {!choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change channels</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => setReplacing(true)}>Replace token</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
        {confirm && (
          <ConfirmDialog title="Disconnect Slack?" confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
            body="Uswah forgets the token and removes Slack from every employee. Messages already posted stay in Slack. To remove the app itself, delete it at api.slack.com/apps." />
        )}
      </div>

      {connected && connection!.channels.length > 0 && (
        <>
          <h2 className="overline" style={{ margin: "12px 0 0" }}>Employee access to Slack</h2>
          {people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
            <div className="tool-grid">{people.map((e) => <SlackAccess key={e.id} employee={e} slack={slack} />)}</div>
          )}
        </>
      )}
    </div>
  );
}
