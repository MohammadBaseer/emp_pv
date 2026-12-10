"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAppState } from "@/lib/store";
import type { Employee } from "@/lib/types";
import { describeGoogle, googleGrant, useIntegrations, type HubProvider } from "./useIntegrations";

/** What the API's callback reports after the visit to Google (`?hub=google-...`). */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "Google connected." },
  cancelled: { ok: false, text: "The sign-in was cancelled on Google. Nothing changed." },
  scopes: { ok: false, text: "Every permission Google asked for must be allowed. Please try again and leave them all ticked." },
  error: { ok: false, text: "Google did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That sign-in link was invalid or too old. Please start again." },
};
const LEVELS = { off: "Off", read: "Read only", write: "Read and propose changes" } as const;
/** A copy of the map without one key. */
const without = (map: Record<string, string>, key: string) => Object.fromEntries(Object.entries(map).filter(([k]) => k !== key));
const SERVICES = [["gmail", "Gmail"], ["calendar", "Calendar"], ["drive", "Drive"]] as const;

/** Integration Tools: one place to connect a service for the project and choose what each employee may do with it. */
export function IntegrationHub() {
  const state = useAppState();
  const { url, hub, canChange, error, setError, reload } = useIntegrations();
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState<Record<string, string>>({});
  const [folder, setFolder] = useState<Record<string, string>>({});
  const people = state.employees.filter((e) => e.status !== "fired");

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const result = OUTCOMES[(query.get("hub") ?? "").replace(/^google-/, "")];
    if (!result) return;
    query.delete("hub");
    const rest = query.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    setOutcome(result);
  }, []);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const connect = (p: HubProvider) => run(async () => { window.location.href = (await api<{ url: string }>(`${url}/${p.id}/authorize`, "POST")).url; });
  const check = (p: HubProvider) => run(async () => { const r = await api<{ ok: boolean; message: string }>(`${url}/${p.id}/check`, "POST"); setOutcome({ ok: r.ok, text: r.message }); reload(); });
  const disconnect = (p: HubProvider) => run(async () => { await api(`${url}/${p.id}`, "DELETE"); setOutcome({ ok: true, text: `${p.name} disconnected. Every employee lost access to it.` }); reload(); });
  /** Changes one employee's access; `scope` holds only what changes. */
  const change = (p: HubProvider, employeeId: string, level: string, scope: object = {}) => run(async () => {
    if (level === "off") await api(`${url}/${p.id}/access/${employeeId}`, "DELETE");
    else await api(`${url}/${p.id}/access/${employeeId}`, "PUT", { level, scope });
    reload();
  });

  // Only the services that connect through the hub today. The others keep their own cards below until they move.
  const shown = hub?.providers.filter((p) => p.id === "google") ?? [];
  return (
    <div className="stack" style={{ maxWidth: 860, marginBottom: 24 }} data-testid="integration-hub">
      {outcome && <p className={outcome.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{outcome.text}</p>}
      {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      {!hub && !error && <p className="muted small">Loading…</p>}
      {shown.map((p) => (
        <div key={p.id} className="card card-pad stack" data-testid={`hub-${p.id}`}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            <strong>{p.name}</strong>
            <span className="spacer" />
            {p.connection
              ? <span className={p.connection.status === "connected" ? "badge success" : "badge danger"}>{p.connection.status === "connected" ? `Connected as ${p.connection.accountLabel}` : "Needs reconnect"}</span>
              : <span className="badge">Not connected</span>}
          </div>
          <p className="small muted" style={{ margin: 0 }}>
            One Google account for the whole project. Employees share it, and you choose what each may do. Anything that sends, creates or changes something is a request that a person approves first. Drive is read only, and only the folder you choose.
          </p>
          {canChange && (
            <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => void connect(p)}>{p.connection ? "Sign in again" : "Connect Google"}</button>
              {p.connection && <button className="btn btn-sm" disabled={busy} onClick={() => void check(p)}>Check connection</button>}
              {p.connection && <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void disconnect(p)}>Disconnect</button>}
            </div>
          )}
          {!canChange && <p className="small muted" style={{ margin: 0 }}>An admin or owner connects services.</p>}
          {p.connection && (people.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Hire an employee first.</p> : (
            <div className="stack">
              {people.map((e) => {
                const grant = googleGrant(hub, e.id);
                const level = hub?.access.find((a) => a.employeeId === e.id && a.provider === p.id)?.level ?? "off";
                const services = grant ? SERVICES.filter(([key]) => grant[key]).map(([key]) => key) : [];
                return (
                  <div key={e.id} className="stack" data-testid={`hub-access-${e.name}`} style={{ borderTop: "1px solid var(--border, #e5e5e5)", paddingTop: 12 }}>
                    <div className="row" style={{ flexWrap: "wrap", gap: 12 }}>
                      <strong style={{ minWidth: 120 }}>{e.name}</strong>
                      <select className="select" style={{ width: "auto" }} aria-label={`${p.name.split(" ")[0]} access for ${e.name}`} value={level} disabled={!canChange || busy} onChange={(ev) => void change(p, e.id, ev.target.value)}>
                        {Object.entries(LEVELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                      <span className="small muted">{describeGoogle(grant)}</span>
                    </div>
                    {grant && canChange && (
                      <div className="stack" style={{ paddingLeft: 12 }}>
                        <div className="row" style={{ flexWrap: "wrap", gap: 16 }}>
                          {SERVICES.map(([key, label]) => (
                            <label key={key} className="row small" style={{ gap: 6 }}>
                              <input type="checkbox" aria-label={`${e.name} may use ${label}`} checked={grant[key]} disabled={busy}
                                onChange={(ev) => void change(p, e.id, level, { services: ev.target.checked ? [...services, key] : services.filter((s) => s !== key) })} />
                              {label}
                            </label>
                          ))}
                        </div>
                        {grant.gmail && (
                          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                            <label className="small" htmlFor={`q-${e.id}`}>Emails {e.name} may read (a Gmail search)</label>
                            <input id={`q-${e.id}`} className="input" style={{ flex: "1 1 240px" }} aria-label={`Emails ${e.name} may read`} value={search[e.id] ?? grant.gmailQuery} placeholder="in:inbox newer_than:7d" onChange={(ev) => setSearch({ ...search, [e.id]: ev.target.value })} />
                            <button className="btn btn-sm" disabled={busy || search[e.id] === undefined} onClick={() => void change(p, e.id, level, { gmailQuery: search[e.id] }).then(() => setSearch((s) => without(s, e.id)))}>Save search</button>
                          </div>
                        )}
                        {grant.drive && (
                          <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
                            <label className="small" htmlFor={`f-${e.id}`}>Folder {e.name} may read (a Drive link)</label>
                            <input id={`f-${e.id}`} className="input" style={{ flex: "1 1 240px" }} aria-label={`Folder ${e.name} may read`} value={folder[e.id] ?? ""} placeholder={grant.folderName ?? "https://drive.google.com/drive/folders/…"} onChange={(ev) => setFolder({ ...folder, [e.id]: ev.target.value })} />
                            <button className="btn btn-sm" disabled={busy || !folder[e.id]} onClick={() => void change(p, e.id, level, { driveFolder: folder[e.id] }).then(() => setFolder((s) => without(s, e.id)))}>Save folder</button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

/** A short line on an employee's profile: what they may do with Google, and where to change it. */
export function GoogleAccessSummary({ employee }: { employee: Employee }) {
  const { hub } = useIntegrations();
  if (!hub?.providers.find((p) => p.id === "google")?.connection) return null;
  return (
    <div className="tool-card" data-testid={`google-summary-${employee.name}`}>
      <div className="tool-name">Google (Gmail, Calendar, Drive)</div>
      <div className="small muted">{employee.name} {describeGoogle(googleGrant(hub, employee.id)).replace(/^No access to Google\.$/, "has no access to Google.")}</div>
    </div>
  );
}
