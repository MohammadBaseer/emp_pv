"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";
import type { IconType } from "react-icons";
import { LuSettings } from "react-icons/lu";
import { SiGmail, SiGooglecalendar, SiGoogledrive } from "react-icons/si";
import { Modal } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDateTime, plural } from "@/lib/format";
import { useAppState } from "@/lib/store";
import type { Employee } from "@/lib/types";
import { describeAccess, grantOf, useIntegrations, type GoogleService, type HubProvider } from "./useIntegrations";

interface ServiceLook {
  id: GoogleService;
  icon: IconType;
  color: string;
  about: string;
  /** What each choice in the access list is called. Drive is read only. */
  levels: { value: "off" | "read" | "write"; label: string }[];
}
const OFF = { value: "off", label: "Off" } as const;
const SERVICES: ServiceLook[] = [
  { id: "gmail", icon: SiGmail, color: "#EA4335", about: "Read email and draft replies. Nothing is sent until a person approves it.", levels: [OFF, { value: "read", label: "Read only" }, { value: "write", label: "Read and draft" }] },
  { id: "calendar", icon: SiGooglecalendar, color: "#4285F4", about: "See the next two weeks and draft events. Nothing is added until a person approves it.", levels: [OFF, { value: "read", label: "Read only" }, { value: "write", label: "Read and draft" }] },
  { id: "drive", icon: SiGoogledrive, color: "#1FA463", about: "Read the documents in one folder you choose. Nothing in Drive is ever changed.", levels: [OFF, { value: "read", label: "Read only" }] },
];

/** What the API's callback reports after the visit to Google (`?hub=<service>-<outcome>`). */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Connected. Now choose which employees may use it." },
  cancelled: { ok: false, text: "The sign-in was cancelled on Google. Nothing changed." },
  scopes: { ok: false, text: "Every permission Google asked for must be allowed. Please try again and leave them all ticked." },
  error: { ok: false, text: "Google did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
};
type Outcome = { ok: boolean; text: string };

/** Integration Tools: each service is connected on its own, shown as a card, and set up in its own window. */
export function IntegrationHub() {
  const integrations = useIntegrations();
  const { url, hub, canChange, error, setError } = integrations;
  const [open, setOpen] = useState<GoogleService | null>(null);
  const [outcome, setOutcome] = useState<Outcome>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const [service, result = ""] = (query.get("hub") ?? "").split("-");
    const found = OUTCOMES[result];
    if (!found) return;
    query.delete("hub");
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setOutcome(found);
    // Straight after connecting, the next step is giving employees access, so its window opens.
    if (result === "connected" && SERVICES.some((s) => s.id === service)) setOpen(service as GoogleService);
  }, []);

  const connect = async (service: GoogleService) => {
    setBusy(true);
    setError("");
    try {
      window.location.assign((await api<{ url: string }>(`${url}/${service}/authorize`, "POST")).url);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const shown = SERVICES.map((look) => ({ look, provider: hub?.providers.find((p) => p.id === look.id) })).filter((s): s is { look: ServiceLook; provider: HubProvider } => !!s.provider);
  const current = shown.find((s) => s.look.id === open);
  return (
    <section className="hub" data-testid="integration-hub">
      <h2 className="overline hub-title">Google</h2>
      {outcome && !current && <p className={outcome.ok ? "small" : "error-text"} role="status">{outcome.text}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}
      {!hub && !error && <p className="muted small">Loading…</p>}
      <div className="tool-grid">
        {shown.map(({ look, provider }) => {
          const connection = provider.connection;
          const working = connection?.status === "connected";
          const users = hub!.access.filter((a) => a.provider === look.id).length;
          const Icon = look.icon;
          return (
            <article key={look.id} className={clsx("tool-card hub-card", working && "on")} data-testid={`hub-${look.id}`}>
              <div className="hub-head">
                <span className="hub-icon" style={{ color: look.color }}><Icon size={24} aria-hidden /></span>
                <div className="hub-name">
                  <div className="tool-name">{provider.name}</div>
                  <div className="hub-status">
                    <span className={clsx("hub-dot", working ? "ok" : connection ? "warn" : "off")} aria-hidden />
                    {working ? "Connected" : connection ? "Needs reconnect" : "Not connected"}
                  </div>
                </div>
                {connection && (
                  <button type="button" className="icon-btn hub-gear" aria-label={`${provider.name} settings`} title="Settings" onClick={() => setOpen(look.id)}>
                    <LuSettings aria-hidden />
                  </button>
                )}
              </div>
              <p className="small muted hub-about">{look.about}</p>
              <div className="hub-foot">
                {connection ? (
                  <>
                    <span className="small hub-account" title={connection.accountLabel}>{connection.accountLabel}</span>
                    {working
                      ? <span className="badge">{plural(users, "employee")}</span>
                      : canChange && <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void connect(look.id)}>Reconnect</button>}
                  </>
                ) : canChange
                  ? <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void connect(look.id)}>Connect {provider.name}</button>
                  : <span className="small muted">An admin or owner can connect it.</span>}
              </div>
            </article>
          );
        })}
      </div>
      {current?.provider.connection && (
        <ServiceSettings look={current.look} provider={current.provider} integrations={integrations} outcome={outcome} canChange={canChange}
          onConnect={() => void connect(current.look.id)} onClose={() => { setOpen(null); setOutcome(undefined); }} />
      )}
    </section>
  );
}

/** The window of one service: its connection, and what each employee may do with it. */
function ServiceSettings({ look, provider, integrations, outcome, canChange, onConnect, onClose }: {
  look: ServiceLook; provider: HubProvider; integrations: ReturnType<typeof useIntegrations>; outcome?: Outcome; canChange: boolean; onConnect: () => void; onClose: () => void;
}) {
  const state = useAppState();
  const { url, hub, reload } = integrations;
  const [message, setMessage] = useState<Outcome | undefined>(outcome);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const connection = provider.connection!;
  const people = state.employees.filter((e) => e.status !== "fired");
  const Icon = look.icon;

  const run = async (work: () => Promise<Outcome | undefined | void>) => {
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage((await work()) ?? undefined);
      reload();
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    }
    setBusy(false);
  };
  const check = () => run(async () => {
    const r = await api<{ ok: boolean; message: string }>(`${url}/${look.id}/check`, "POST");
    return { ok: r.ok, text: r.message };
  });
  const disconnect = () => run(async () => {
    await api(`${url}/${look.id}`, "DELETE");
    onClose();
  });
  /** Changes one employee's access; `scope` holds only what changes. */
  const change = (employeeId: string, level: string, scope: object = {}) => run(async () => {
    if (level === "off") await api(`${url}/${look.id}/access/${employeeId}`, "DELETE");
    else await api(`${url}/${look.id}/access/${employeeId}`, "PUT", { level, scope });
    setDrafts((d) => Object.fromEntries(Object.entries(d).filter(([key]) => key !== employeeId)));
    return { ok: true, text: "Saved." };
  });

  return (
    <Modal title={`${provider.name} settings`} onClose={onClose} wide>
      <div className="hub-account-box">
        <span className="hub-icon" style={{ color: look.color }}><Icon size={24} aria-hidden /></span>
        <div className="hub-name">
          <div className="tool-name">{connection.accountLabel}</div>
          <div className="hub-status">
            <span className={clsx("hub-dot", connection.status === "connected" ? "ok" : "warn")} aria-hidden />
            {connection.status === "connected" ? "Connected" : "Needs reconnect"}
            {connection.checkedAt && <span className="muted" suppressHydrationWarning> · checked {formatDateTime(Date.parse(connection.checkedAt))}</span>}
          </div>
        </div>
        {canChange && (
          <div className="hub-actions">
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void check()}>Check</button>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={onConnect}>Change account</button>
          </div>
        )}
      </div>
      {message && <p className={message.ok ? "small" : "error-text"} role="status">{message.text}</p>}

      <h3 className="overline hub-title">Who may use it</h3>
      {people.length === 0 && <p className="small muted">Hire an employee first.</p>}
      <ul className="hub-people">
        {people.map((e) => {
          const grant = hub?.access.find((a) => a.employeeId === e.id && a.provider === look.id);
          const level = grant?.level ?? "off";
          const saved = look.id === "gmail" ? grant?.scope.gmailQuery ?? "" : "";
          const value = drafts[e.id] ?? saved;
          return (
            <li key={e.id} data-testid={`hub-access-${e.name}`}>
              <div className="hub-person">
                <div className="hub-name">
                  <strong>{e.name}</strong>
                  <span className="small muted">{describeAccess(look.id, grant)}</span>
                </div>
                <select className="select hub-level" aria-label={`${provider.name} access for ${e.name}`} value={level} disabled={!canChange || busy} onChange={(ev) => void change(e.id, ev.target.value)}>
                  {look.levels.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </div>
              {grant && canChange && look.id !== "calendar" && (
                <form className="hub-limit" onSubmit={(ev) => { ev.preventDefault(); void change(e.id, level, look.id === "gmail" ? { gmailQuery: value } : { driveFolder: value }); }}>
                  <input className="input" value={value} onChange={(ev) => setDrafts({ ...drafts, [e.id]: ev.target.value })}
                    aria-label={look.id === "gmail" ? `Emails ${e.name} may read` : `Folder ${e.name} may read`}
                    placeholder={look.id === "gmail" ? "Gmail search, for example: in:inbox newer_than:7d" : grant.scope.driveFolderName ? `Current: ${grant.scope.driveFolderName}. Paste another link to change it` : "Paste the link of a Drive folder"} />
                  <button className="btn btn-secondary btn-sm" disabled={busy || drafts[e.id] === undefined || (look.id === "drive" && !value)}>{look.id === "gmail" ? "Save search" : "Save folder"}</button>
                </form>
              )}
            </li>
          );
        })}
      </ul>

      {canChange && (
        <div className="hub-danger">
          {confirming ? (
            <>
              <span className="small">Disconnect {provider.name}? Every employee loses access to it.</span>
              <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
              <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => void disconnect()}>Yes, disconnect</button>
            </>
          ) : <button className="btn btn-ghost btn-sm" onClick={() => setConfirming(true)}>Disconnect</button>}
        </div>
      )}
    </Modal>
  );
}

/** A short card on an employee's profile: what they may do with each connected Google service. */
export function GoogleAccessSummary({ employee }: { employee: Employee }) {
  const { hub } = useIntegrations();
  const connected = SERVICES.filter((s) => hub?.providers.find((p) => p.id === s.id)?.connection);
  return (
    <>
      {connected.map((s) => {
        const Icon = s.icon;
        const grant = grantOf(hub, employee.id, s.id);
        return (
          <div key={s.id} className={clsx("tool-card", grant && "on")} data-testid={`${s.id}-summary-${employee.name}`}>
            <div className="hub-head">
              <span className="hub-icon" style={{ color: s.color }}><Icon size={22} aria-hidden /></span>
              <div className="hub-name">
                <div className="tool-name">{hub!.providers.find((p) => p.id === s.id)!.name}</div>
                <div className="small muted">{describeAccess(s.id, grant)}</div>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
