"use client";

import clsx from "clsx";
import { useState, type ReactNode } from "react";
import type { IconType } from "react-icons";
import { LuSettings } from "react-icons/lu";

/** The pieces every tool on the Tools page is built from: its card, and the parts of its settings window. */
export interface ToolLook { icon: IconType; color: string }
export type ToolHealth = "ok" | "warn" | "off";
export const HEALTH_LABEL: Record<ToolHealth, string> = { ok: "Connected", warn: "Needs reconnect", off: "Not connected" };

export function ToolIcon({ look, size = 24 }: { look: ToolLook; size?: number }) {
  const Icon = look.icon;
  return <span className="hub-icon" style={{ color: look.color }}><Icon size={size} aria-hidden /></span>;
}

function Status({ health, children }: { health: ToolHealth; children?: ReactNode }) {
  return (
    <div className="hub-status">
      <span className={clsx("hub-dot", health)} aria-hidden />
      {HEALTH_LABEL[health]}
      {children}
    </div>
  );
}

/** One tool: what it is, whether it is connected, and (when there is something to set up) the settings icon. */
export function ToolCard({ testId, name, look, about, health, onSettings, children }: {
  testId: string; name: string; look: ToolLook; about: string; health: ToolHealth; onSettings?: () => void; children: ReactNode;
}) {
  return (
    <article className={clsx("tool-card hub-card", health === "ok" && "on")} data-testid={testId}>
      <div className="hub-head">
        <ToolIcon look={look} />
        <div className="hub-name">
          <div className="tool-name">{name}</div>
          <Status health={health} />
        </div>
        {onSettings && (
          <button type="button" className="icon-btn hub-gear" aria-label={`${name} settings`} title="Settings" onClick={onSettings}>
            <LuSettings aria-hidden />
          </button>
        )}
      </div>
      <p className="small muted hub-about">{about}</p>
      <div className="hub-foot">{children}</div>
    </article>
  );
}

/** The connected account at the top of a settings window, with what can be done to the connection. */
export function AccountBox({ look, account, health, note, children }: { look: ToolLook; account: string; health: ToolHealth; note?: string; children?: ReactNode }) {
  return (
    <div className="hub-account-box">
      <ToolIcon look={look} />
      <div className="hub-name">
        <div className="tool-name">{account}</div>
        <Status health={health}>{note && <span className="muted" suppressHydrationWarning> · {note}</span>}</Status>
      </div>
      {children && <div className="hub-actions">{children}</div>}
    </div>
  );
}

/** Disconnecting, at the bottom of a settings window. It asks once more, in place. */
export function DisconnectRow({ name, warning, busy, onDisconnect }: { name: string; warning: string; busy: boolean; onDisconnect: () => void }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="hub-danger">
      {confirming ? (
        <>
          <span className="small">Disconnect {name}? {warning}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
          <button className="btn btn-danger btn-sm" disabled={busy} onClick={onDisconnect}>Yes, disconnect</button>
        </>
      ) : <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>Disconnect</button>}
    </div>
  );
}
