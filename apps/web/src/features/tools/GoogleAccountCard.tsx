"use client";

import clsx from "clsx";
import { useState, type ReactNode } from "react";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import type { Employee } from "@/lib/types";
import type { GoogleAccount, GoogleAccountsState, GoogleService } from "./useGoogleAccounts";

const LABELS: Record<GoogleService, string> = { calendar: "Calendar", drive: "Drive" };

/** One employee's own Google account for Calendar or Drive: sign in for it, check it, forget it. `extra` adds the service's own settings. */
export function GoogleAccountCard({ service, employee, google, icon, summary, extra }: {
  service: GoogleService; employee: Employee; google: GoogleAccountsState; icon: ReactNode;
  summary: (account: GoogleAccount) => string;
  extra?: (account: GoogleAccount, run: (work: () => Promise<unknown>) => Promise<void>, mine: string) => ReactNode;
}) {
  const { url, connection, canChange, reload } = google;
  const account = connection?.accounts.find((a) => a.employeeId === employee.id && a.service === service);
  const mine = `${url}/employees/${employee.id}/${service}`;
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
  const check = () => run(async () => {
    setChecked(await api<{ ok: boolean; message: string }>(`${mine}/check`, "POST"));
    reload();
  });
  const disconnect = () => run(async () => {
    setConfirm(false);
    await api(mine, "DELETE");
    setChecked(undefined);
    reload();
    toast(`${LABELS[service]} disconnected for ${employee.name}`);
  });
  const fired = employee.status === "fired";
  const withReload = async (work: () => Promise<unknown>) => run(async () => { await work(); reload(); });

  return (
    <div className={clsx("tool-card", account && "on")} data-testid={`${service}-access-${employee.name}`}>
      <div className="stack">
        <div className="row" style={{ gap: 14, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 160px" }}>
            <div className="tool-name">{employee.name}</div>
            <div className="small muted" suppressHydrationWarning>
              {!account ? `No ${LABELS[service]} account` : account.status === "revoked" ? `${account.email} · needs reconnecting` : `${account.email} · ${summary(account)}`}
            </div>
          </div>
          {!account && canChange && !fired && connection?.available && (
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={signIn}>{icon} Connect with Google</button>
          )}
        </div>
        {account && (
          <>
            <div className="small faint" suppressHydrationWarning>
              Connected {formatDate(Date.parse(account.connectedAt))}{account.checkedAt && ` · last checked ${formatDateTime(Date.parse(account.checkedAt))}`}
            </div>
            {extra?.(account, withReload, mine)}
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
        <ConfirmDialog title={`Disconnect ${employee.name}'s ${LABELS[service]}?`} confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
          body="Uswah forgets the connection and tells Google to cancel it. Nothing already created is removed." />
      )}
    </div>
  );
}
