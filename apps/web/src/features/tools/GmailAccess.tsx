"use client";

import clsx from "clsx";
import { useState } from "react";
import { SiGmail } from "react-icons/si";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import type { Employee } from "@/lib/types";
import type { GmailLevel, GmailState } from "./useGmail";

/** One employee's own Gmail account: sign in for it, what it may read, and whether it may draft emails. */
export function GmailAccess({ employee, gmail }: { employee: Employee; gmail: GmailState }) {
  const { url, connection, canChange, reload } = gmail;
  const account = connection?.accounts.find((a) => a.employeeId === employee.id);
  const mine = `${url}/employees/${employee.id}/gmail`;
  const [query, setQuery] = useState<string>();
  const [checked, setChecked] = useState<{ ok: boolean; message: string }>();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (e) {
      toast((e as Error).message, "error");
    }
    setBusy(false);
  };
  /** Signing in and allowing access happen on Google. */
  const signIn = () => run(async () => {
    window.location.assign((await api<{ url: string }>(`${mine}/authorize`, "POST")).url);
  });
  const change = (body: { level?: GmailLevel; query?: string }, message: string) => run(async () => {
    await api(mine, "PUT", body);
    setQuery(undefined);
    reload();
    toast(message);
  });
  const check = () => run(async () => {
    setChecked(await api<{ ok: boolean; message: string }>(`${mine}/check`, "POST"));
    reload();
  });
  const disconnect = () => run(async () => {
    setConfirm(false);
    await api(mine, "DELETE");
    setChecked(undefined);
    reload();
    toast(`Gmail disconnected for ${employee.name}`);
  });

  const fired = employee.status === "fired";
  return (
    <div className={clsx("tool-card", account && "on")} data-testid={`gmail-access-${employee.name}`}>
      <div className="stack">
        <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 160px" }}>
            <div className="tool-name">{employee.name}</div>
            <div className="small muted" suppressHydrationWarning>
              {!account ? "No Gmail account" : account.status === "revoked" ? `${account.email} · needs reconnecting` : `${account.email} · ${account.level === "send" ? "reads and drafts emails" : "reads emails"}`}
            </div>
          </div>
          {!account && canChange && !fired && connection?.available && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={signIn}><SiGmail aria-hidden /> Connect with Google</button>
          )}
          {account && (
            <select className="select" style={{ width: "auto" }} aria-label={`Gmail access for ${employee.name}`} value={account.level}
              disabled={!canChange || busy || fired} onChange={(e) => void change({ level: e.target.value as GmailLevel }, `Gmail access saved for ${employee.name}`)}>
              <option value="read">Read</option>
              <option value="send">Read and draft emails</option>
            </select>
          )}
        </div>
        {account && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Connected {formatDate(Date.parse(account.connectedAt))}{account.checkedAt && ` · last checked ${formatDateTime(Date.parse(account.checkedAt))}`}
            </div>
            <div className="field">
              <label htmlFor={`gmail-query-${employee.id}`}>Emails {employee.name} may read (a Gmail search)</label>
              <div className="row">
                <input id={`gmail-query-${employee.id}`} className="input mono" style={{ flex: 1 }} value={query ?? account.readQuery} disabled={!canChange}
                  onChange={(e) => setQuery(e.target.value)} placeholder="in:inbox newer_than:7d" />
                {canChange && <button className="btn btn-secondary btn-sm" disabled={busy || query === undefined || !query.trim()} onClick={() => void change({ query: (query ?? "").trim() }, "Search saved")}>Save search</button>}
              </div>
              <p className="small faint" style={{ margin: 0 }}>For example label:support newer_than:7d. The 10 newest matching emails are shown to the employee.</p>
            </div>
            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                <button className="btn btn-ghost btn-sm" disabled={busy || fired} onClick={signIn}>Reconnect</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
      </div>
      {confirm && (
        <ConfirmDialog title={`Disconnect ${employee.name}'s Gmail?`} confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
          body="Uswah forgets the connection and tells Google to cancel it. Emails already sent stay sent." />
      )}
    </div>
  );
}
