"use client";

import { useEffect, useState } from "react";
import { SiNotion } from "react-icons/si";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { NotionAccess } from "./NotionAccess";
import { SignInButton, useSignInOutcome } from "./SignInWindow";
import { useNotion, type NotionItem, type NotionState } from "./useNotion";

/** Choose which items employees may use, from what Notion lists. */
function ItemPicker({ notion, onDone }: { notion: NotionState; onDone: () => void }) {
  const { url, connection, error, setError } = notion;
  const [available, setAvailable] = useState<NotionItem[]>();
  const [picked, setPicked] = useState(new Set((connection?.items ?? []).map((c) => c.id)));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ data: NotionItem[] }>(`${url}/available-items`).then((r) => setAvailable(r.data), (e: Error) => setError(e.message));
  }, [url, setError]);

  const toggle = (id: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(id)) next.add(id);
    return next;
  });
  const save = async () => {
    setBusy(true);
    try {
      await api(`${url}/items`, "PUT", { items: [...picked] });
      toast("Items saved");
      notion.reload();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="stack" data-testid="notion-picker">
      <strong className="small">Pages and databases employees may use</strong>
      {!available && !error && <p className="small muted">Loading pages and databases…</p>}
      {available?.length === 0 && <p className="small muted">The integration cannot see any page yet. In Notion, open a page, choose the … menu, then Connections, and add the integration; then come back.</p>}
      {available?.map((c) => (
        <label key={c.id} className="row small">
          <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={c.title} />
          <strong>{c.title}</strong> <span className="badge">{c.kind === "database" ? "Database" : "Page"}</span>
        </label>
      ))}
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={busy || !available} onClick={save}>Save pages</button>
        <button className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

/** The project's Notion: an integration token pasted once, the pages and databases employees may use, and who may read them or draft new pages. */
export function NotionTool() {
  const state = useAppState();
  const notion = useNotion();
  const { url, connection, canChange, error, setError, reload } = notion;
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
    toast("Notion connected");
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
    toast("Notion disconnected");
  });

  const connected = connection?.connected;
  const people = state.employees.filter((e) => e.status !== "fired");
  const choosing = !!connected && canChange && (picking || connection!.items.length === 0);
  const signedIn = useSignInOutcome("notion", "Notion");
  const manual = (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <ol className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
        <li>In Notion, open Settings, then Connections, and create an internal integration. Copy its token.</li>
        <li>Share each page or database you want to use with the integration (… menu, then Connections).</li>
        <li>Paste the token here (it starts with ntn_), then choose the pages employees may use.</li>
      </ol>
      <div className="field">
        <label htmlFor="notion-token">Integration token</label>
        <input id="notion-token" className="input mono" type="password" autoComplete="off" placeholder="ntn_…" value={token} onChange={(e) => setToken(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy || !token.trim()}><SiNotion aria-hidden /> Connect Notion</button>
        {replacing && <button className="btn btn-ghost" type="button" onClick={() => { setReplacing(false); setToken(""); }}>Cancel</button>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>The token is stored encrypted and is never shown again.</p>
    </form>
  );
  // With sign-in set up on the server, the window is the main way and pasting a token is the second.
  const form = connection?.signIn ? (
    <div className="stack">
      <SignInButton url={url} label="Notion" icon={<SiNotion aria-hidden />} busy={busy} run={run} />
      <details><summary className="small muted" style={{ cursor: "pointer" }}>Or paste a token instead</summary><div style={{ marginTop: 12 }}>{manual}</div></details>
    </div>
  ) : manual;

  return (
    <div className="stack" style={{ maxWidth: 860, marginTop: 24 }}>
      <div className="card card-pad stack" data-testid="notion-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <SiNotion size={22} aria-hidden />
          <strong>Notion</strong>
          <span className="spacer" />
          {connection && (
            <span className={connection.status === "revoked" ? "badge danger" : connected ? "badge success" : "badge"}>
              {connection.status === "revoked" ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
            </span>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>One connection for the project. Admins choose the pages and databases and which employees may use them. A page is created only after an admin or owner approves it.</p>
        {signedIn && <p className={signedIn.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{signedIn.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}

        {connection && !connection.available && <p className="small muted" style={{ margin: 0 }}>This server cannot store secrets yet, so Notion cannot be connected. Ask the platform admin.</p>}
        {connection?.available && !connected && (canChange ? form : <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect Notion.</p>)}

        {connection && connected && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Workspace <strong>{connection.workspaceName}</strong> · integration {connection.botName} · connected {formatDate(Date.parse(connection.connectedAt!))}
              {connection.checkedAt && ` · last checked ${formatDateTime(Date.parse(connection.checkedAt))}`}
            </div>
            {!choosing && connection.items.map((c) => (
              <div key={c.id} className="list-row" data-testid={`notion-item-${c.title}`}>
                <strong>{c.title}</strong> <span className="badge">{c.kind === "database" ? "Database" : "Page"}</span>
              </div>
            ))}
            {choosing && <ItemPicker notion={notion} onDone={() => setPicking(false)} />}
            {replacing && canChange && form}
            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                {!choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change pages</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => setReplacing(true)}>Replace token</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
        {confirm && (
          <ConfirmDialog title="Disconnect Notion?" confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
            body="Uswah forgets the token and removes Notion from every employee. Pages already created stay in Notion. To revoke the token itself, delete the integration in Notion under Settings, Connections." />
        )}
      </div>

      {connected && connection!.items.length > 0 && (
        <>
          <h2 className="overline" style={{ margin: "12px 0 0" }}>Employee access to Notion</h2>
          {people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
            <div className="tool-grid">{people.map((e) => <NotionAccess key={e.id} employee={e} notion={notion} />)}</div>
          )}
        </>
      )}
    </div>
  );
}
