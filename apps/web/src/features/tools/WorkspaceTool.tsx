"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Modal, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime, plural } from "@/lib/format";
import { useAppState } from "@/lib/store";
import type { Employee } from "@/lib/types";
import { SignInButton, useSignInOutcome } from "./SignInWindow";
import { AccountBox, DisconnectRow, ToolCard, type ToolHealth, type ToolLook } from "./ToolCard";

/** What the connections set up with a sign-in or a pasted secret have in common. */
interface Connection {
  connected: boolean; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  access: { employeeId: string }[];
  /** Whether the server can store the secret. */
  available: boolean;
  /** Whether the server can open the service's own sign-in window. */
  signIn: boolean;
}
export interface ToolState {
  url: string; connection?: Connection; canChange: boolean; error: string; setError: (message: string) => void; reload: () => void;
}

export interface WorkspaceToolProps<Item extends { id: string }> {
  id: "slack" | "linear" | "notion" | "gitlab" | "facebook" | "instagram";
  name: string;
  look: ToolLook;
  about: string;
  tool: ToolState;
  /** The connected workspace, and anything else worth saying about whose connection it is. */
  account: string;
  owner?: string;
  /** The secret that can be pasted: where it is sent, what it is called and how to get one. */
  secret: { field: "token" | "key"; label: string; placeholder: string; steps: string[] };
  /** What admins pick for employees to use: channels, teams, pages or projects. Not there when the connection is one account. */
  items?: {
    path: "channels" | "teams" | "items" | "projects";
    heading: string;
    loading: string;
    none: string;
    save: string;
    saved: string;
    change: string;
    chosen: Item[];
    key: (item: Item) => string;
    checkboxLabel: (item: Item) => string;
    show: (item: Item) => ReactNode;
  };
  person: (employee: Employee) => ReactNode;
  disconnectWarning: string;
}

/** Choose what employees may use, from what the service lists. */
function Picker<Item extends { id: string }>({ id, tool, items, onDone, cancellable }: Pick<WorkspaceToolProps<Item>, "id" | "tool"> & { items: NonNullable<WorkspaceToolProps<Item>["items"]>; onDone: () => void; cancellable: boolean }) {
  const { url, error, setError } = tool;
  const [available, setAvailable] = useState<Item[]>();
  const [picked, setPicked] = useState(new Set(items.chosen.map((c) => c.id)));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ data: Item[] }>(`${url}/available-${items.path}`).then((r) => setAvailable(r.data), (e: Error) => setError(e.message));
  }, [url, items.path, setError]);

  const toggle = (itemId: string) => setPicked((now) => {
    const next = new Set(now);
    if (!next.delete(itemId)) next.add(itemId);
    return next;
  });
  const save = async () => {
    setBusy(true);
    try {
      await api(`${url}/${items.path}`, "PUT", { [items.path]: [...picked] });
      toast(items.saved);
      tool.reload();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <div className="stack" data-testid={`${id}-picker`}>
      {!available && !error && <p className="small muted">{items.loading}</p>}
      {available?.length === 0 && <p className="small muted">{items.none}</p>}
      {available?.map((c) => (
        <label key={c.id} className="row small">
          <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} aria-label={items.checkboxLabel(c)} />
          {items.show(c)}
        </label>
      ))}
      <div className="row">
        <button className="btn btn-primary btn-sm" disabled={busy || !available} onClick={save}>{items.save}</button>
        {cancellable && <button className="btn btn-ghost btn-sm" onClick={onDone}>Cancel</button>}
      </div>
    </div>
  );
}

/** A tool connected through its sign-in window or a pasted secret: one card, and a window to set it up. */
export function WorkspaceTool<Item extends { id: string } = { id: string }>(props: WorkspaceToolProps<Item>) {
  const { id, name, look, about, tool, account } = props;
  const { connection, canChange, error } = tool;
  const [open, setOpen] = useState(false);
  const signedIn = useSignInOutcome(id, name);
  // Straight after signing in, the next step is choosing what employees may use, so the window opens.
  useEffect(() => { if (signedIn?.ok) setOpen(true); }, [signedIn]);

  const health: ToolHealth = !connection?.connected ? "off" : connection.status === "revoked" ? "warn" : "ok";
  const hasWindow = !!connection && (connection.connected || (connection.available && canChange));
  return (
    <>
      <ToolCard testId={`${id}-tool`} name={name} look={look} about={about} health={health} onSettings={connection?.connected ? () => setOpen(true) : undefined}>
        {!connection ? <span className={error ? "error-text small" : "small muted"}>{error || "Loading…"}</span>
          : connection.connected ? (
            <>
              <span className="small hub-account" title={account}>{account}</span>
              {health === "ok" ? <span className="badge">{plural(connection.access.length, "employee")}</span>
                : canChange && <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Reconnect</button>}
            </>
          ) : !connection.available ? <span className="small muted">This server cannot store secrets yet. Ask the platform admin.</span>
            : canChange ? (
              <>
                <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Connect {name}</button>
                {signedIn && !signedIn.ok && <span className="error-text small" role="status">{signedIn.text}</span>}
              </>
            ) : <span className="small muted">An admin or owner can connect it.</span>}
      </ToolCard>
      {open && hasWindow && <Settings {...props} message={signedIn} onClose={() => setOpen(false)} />}
    </>
  );
}

function Settings<Item extends { id: string }>({ id, name, look, tool, account, owner, secret, items, person, disconnectWarning, message, onClose }: WorkspaceToolProps<Item> & {
  message?: { ok: boolean; text: string }; onClose: () => void;
}) {
  const state = useAppState();
  const { url, canChange, error, setError, reload } = tool;
  const connection = tool.connection!;
  const [value, setValue] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [picking, setPicking] = useState(false);
  const [notice, setNotice] = useState(message);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    setNotice(undefined);
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const connect = () => run(async () => {
    await api(`${url}/${secret.field}`, "PUT", { [secret.field]: value.trim() });
    // The secret is not kept anywhere in the page once it is sent.
    setValue("");
    setReplacing(false);
    reload();
    toast(`${name} connected`);
  });
  const check = () => run(async () => {
    const r = await api<{ ok: boolean; message: string }>(`${url}/check`, "POST");
    setNotice({ ok: r.ok, text: r.message });
    reload();
  });
  const disconnect = () => run(async () => {
    await api(url, "DELETE");
    onClose();
    reload();
    toast(`${name} disconnected`);
  });

  const choosing = !!items && connection.connected && canChange && (picking || items.chosen.length === 0);
  const people = state.employees.filter((e) => e.status !== "fired");
  const manual = (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void connect(); }}>
      <ol className="small muted" style={{ margin: 0, paddingInlineStart: 18 }}>
        {secret.steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      <div className="field">
        <label htmlFor={`${id}-secret`}>{secret.label}</label>
        <input id={`${id}-secret`} className="input mono" type="password" autoComplete="off" placeholder={secret.placeholder} value={value} onChange={(e) => setValue(e.target.value)} />
      </div>
      <div className="row">
        <button className="btn btn-primary" type="submit" disabled={busy || !value.trim()}>Connect {name}</button>
        {replacing && <button className="btn btn-ghost" type="button" onClick={() => { setReplacing(false); setValue(""); }}>Cancel</button>}
      </div>
      <p className="small faint" style={{ margin: 0 }}>The {secret.field} is stored encrypted and is never shown again.</p>
    </form>
  );
  const Icon = look.icon;
  // With sign-in set up on the server, the window is the main way and pasting a secret is the second.
  const form = connection.signIn ? (
    <div className="stack">
      <SignInButton url={url} label={name} icon={<Icon aria-hidden />} busy={busy} run={run} />
      <details><summary className="small muted" style={{ cursor: "pointer" }}>Or paste a token instead</summary><div style={{ marginTop: 12 }}>{manual}</div></details>
    </div>
  ) : manual;

  return (
    <Modal title={`${name} settings`} onClose={onClose} wide>
      {connection.connected && (
        <AccountBox look={look} account={account} health={connection.status === "revoked" ? "warn" : "ok"}
          note={[owner, connection.checkedAt ? `checked ${formatDateTime(Date.parse(connection.checkedAt))}` : `connected ${formatDate(Date.parse(connection.connectedAt!))}`].filter(Boolean).join(" · ")}>
          {canChange && (
            <>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void check()}>Check</button>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => setReplacing(true)}>Replace {secret.field}</button>
            </>
          )}
        </AccountBox>
      )}
      {notice && <p className={notice.ok ? "small" : "error-text"} role="status">{notice.text}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}

      {!connection.connected ? form : (
        <>
          {replacing && canChange && form}
          {items && (
            <>
              <div className="hub-section-head">
                <h3 className="overline hub-title">{items.heading}</h3>
                {canChange && !choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>{items.change}</button>}
              </div>
              {choosing ? <Picker id={id} tool={tool} items={items} cancellable={items.chosen.length > 0} onDone={() => setPicking(false)} /> : (
                <ul className="hub-items">
                  {items.chosen.map((c) => <li key={c.id} className="row small" data-testid={`${id}-${items.path.slice(0, -1)}-${items.key(c)}`}>{items.show(c)}</li>)}
                </ul>
              )}
            </>
          )}

          {(!items || items.chosen.length > 0) && (
            <>
              <h3 className="overline hub-title">Who may use it</h3>
              {people.length === 0 && <p className="small muted">Hire an employee first.</p>}
              <ul className="hub-people">{people.map((e) => <li key={e.id}>{person(e)}</li>)}</ul>
            </>
          )}
          {canChange && <DisconnectRow name={name} warning={disconnectWarning} busy={busy} onDisconnect={() => void disconnect()} />}
        </>
      )}
    </Modal>
  );
}
