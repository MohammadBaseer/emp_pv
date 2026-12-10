"use client";

import { useEffect, useState } from "react";
import { SiGithub } from "react-icons/si";
import { Modal, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime, plural } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { GitHubAccess } from "./GitHubAccess";
import { BranchSelect, RepositoryPicker, Visibility } from "./GitHubRepositories";
import { AccountBox, DisconnectRow, ToolCard, type ToolHealth } from "./ToolCard";
import { useGitHub, type GitHubState, type SelectedRepo } from "./useGitHub";

const LOOK = { icon: SiGithub, color: "var(--text-strong)" };

type Outcome = { ok: boolean; text: string };
/** What the API's callback reports after the visit to GitHub. */
const OUTCOMES: Record<string, Outcome> = {
  connected: { ok: true, text: "GitHub authorized." },
  cancelled: { ok: false, text: "Authorization was cancelled on GitHub. Nothing changed." },
  error: { ok: false, text: "GitHub did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That authorization link was invalid or too old. Please start again." },
  app_ready: { ok: true, text: "GitHub is set up on this server. Now connect this project." },
};

/** The project's GitHub: one card, and a window for its repositories and who may use them. */
export function GitHubTool() {
  const github = useGitHub();
  const { url, connection, canChange, platformAdmin, error, setError } = github;
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>();

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const result = OUTCOMES[query.get("github") ?? ""];
    if (!result) return;
    window.history.replaceState(null, "", window.location.pathname);
    setOutcome(result);
    // Straight after authorizing, the next step is choosing repositories, so the window opens.
    if (result.ok) setOpen(true);
  }, []);

  const connect = async () => {
    setError("");
    try {
      window.location.assign((await api<{ url: string }>(`${url}/authorize`, "POST")).url);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const health: ToolHealth = !connection?.connected ? "off" : connection.status === "revoked" ? "warn" : "ok";
  const account = connection?.accounts.map((a) => a.login).join(", ") ?? "";
  return (
    <>
      <ToolCard testId="github-tool" name="GitHub" look={LOOK} health={health} onSettings={connection?.connected ? () => setOpen(true) : undefined}
        about="Read issues and code, and draft issues and pull requests. Nothing is created until a person approves it.">
        {!connection ? <span className={error ? "error-text small" : "small muted"}>{error || "Loading…"}</span>
          : connection.connected ? (
            <>
              <span className="small hub-account" title={account}>{account}</span>
              {health === "ok" ? <span className="badge">{plural(connection.access.length, "employee")}</span>
                : canChange && <button className="btn btn-primary btn-sm" onClick={() => void connect()}>Reconnect</button>}
            </>
          ) : !connection.appAvailable ? (platformAdmin
            ? <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>Set up GitHub</button>
            : <span className="small muted">Not set up on this server yet. Ask the platform admin.</span>
          ) : canChange ? (
            <>
              <button className="btn btn-primary btn-sm" onClick={() => void connect()}>Connect GitHub</button>
              {(error || (outcome && !outcome.ok)) && <span className="error-text small" role="status">{error || outcome!.text}</span>}
            </>
          ) : <span className="small muted">An admin or owner can connect it.</span>}
      </ToolCard>
      {open && connection && <Settings github={github} outcome={outcome} onClose={() => { setOpen(false); setOutcome(undefined); }} />}
    </>
  );
}

function Settings({ github, outcome, onClose }: { github: GitHubState; outcome?: Outcome; onClose: () => void }) {
  const state = useAppState();
  const { projectId, url, canChange, platformAdmin, error, setError, reload } = github;
  const connection = github.connection!;
  const [notice, setNotice] = useState(outcome);
  const [picking, setPicking] = useState(false);
  const [organization, setOrganization] = useState("");
  const [busy, setBusy] = useState(false);
  // The outcome can arrive after the window has opened.
  useEffect(() => { setNotice(outcome); }, [outcome]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e) {
      setError((e as Error).message === "Invalid request" ? "Enter the organization's GitHub name, or leave it empty." : (e as Error).message);
    }
    setBusy(false);
  };
  const changed = () => {
    setNotice(undefined);
    reload();
  };
  /** Signing in and granting access happen on github.com. */
  const visitGitHub = (page: "url" | "installUrl") => run(async () => {
    window.location.assign((await api<{ url: string; installUrl: string }>(`${url}/authorize`, "POST"))[page]);
  });
  /** GitHub receives the app's description as a form post and sends the keys back to the API. */
  const setUp = () => run(async () => {
    const { action, manifest } = await api<{ action: string; manifest: string }>("/admin/github-app", "POST", { projectId, organization: organization.trim() || undefined });
    const form = Object.assign(document.createElement("form"), { method: "post", action });
    form.append(Object.assign(document.createElement("input"), { type: "hidden", name: "manifest", value: manifest }));
    document.body.append(form);
    form.submit();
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
    toast("GitHub disconnected");
  });
  const setBranch = (repo: SelectedRepo, branch: string) => run(async () => {
    const repositories = connection.repositories.map((r) => ({ id: r.id, branch: r.id === repo.id ? branch : r.branch }));
    await api(`${url}/repositories`, "PUT", { repositories });
    changed();
    toast("Branch saved");
  });

  const people = state.employees.filter((e) => e.status !== "fired");
  const choosing = connection.connected && canChange && (picking || connection.repositories.length === 0);

  return (
    <Modal title="GitHub settings" onClose={onClose} wide>
      {connection.connected && (
        <AccountBox look={LOOK} account={connection.accounts.map((a) => a.login).join(", ") || "GitHub"} health={connection.status === "revoked" ? "warn" : "ok"}
          note={connection.lastSyncedAt ? `Last synced ${formatDateTime(Date.parse(connection.lastSyncedAt))}` : `Connected ${formatDate(Date.parse(connection.connectedAt!))}`}>
          {canChange && (
            <>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void check()}>Check</button>
              <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => void visitGitHub("url")}>Reconnect</button>
            </>
          )}
        </AccountBox>
      )}
      {notice && <p className={notice.ok ? "small" : "error-text"} role="status">{notice.text}</p>}
      {error && <p className="error-text" role="alert">{error}</p>}

      {!connection.appAvailable && platformAdmin && (
        <div className="stack">
          <p className="small muted" style={{ margin: 0 }}>Set up GitHub once for this server. You confirm on github.com; there are no keys to copy.</p>
          <div className="field">
            <label htmlFor="gh-org">GitHub organization (optional)</label>
            <input id="gh-org" className="input" placeholder="Leave empty to use your own account" value={organization} onChange={(e) => setOrganization(e.target.value)} />
          </div>
          <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => void setUp()}><SiGithub aria-hidden /> Continue on GitHub</button>
        </div>
      )}

      {connection.appAvailable && !connection.connected && canChange && (
        <div className="stack">
          <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => void visitGitHub("url")}><SiGithub aria-hidden /> Connect GitHub</button>
          <p className="small faint" style={{ margin: 0 }}>You sign in and choose what to share on github.com. Uswah never sees your password.</p>
        </div>
      )}

      {connection.connected && (
        <>
          <div className="hub-section-head">
            <h3 className="overline hub-title">Repositories</h3>
            {canChange && (
              <div className="hub-actions">
                {!choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change repositories</button>}
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void visitGitHub("installUrl")}>Edit access on GitHub</button>
              </div>
            )}
          </div>
          {choosing ? (
            <RepositoryPicker url={url} selected={connection.repositories} onCancel={connection.repositories.length ? () => setPicking(false) : undefined}
              onSaved={() => { setPicking(false); changed(); }} />
          ) : (
            <ul className="hub-items">
              {connection.repositories.map((r) => (
                <li key={r.id} className="row" style={{ flexWrap: "wrap" }} data-testid={`github-repo-${r.fullName}`}>
                  <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                    <div className="row" style={{ flexWrap: "wrap" }}>
                      <strong>{r.fullName}</strong><Visibility isPrivate={r.private} />
                      {r.fullName === connection.repo && <span className="badge primary">Project repository</span>}
                    </div>
                    <a className="link-btn small" href={r.url} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>{r.url}</a>
                  </div>
                  {canChange
                    ? <BranchSelect url={url} repoId={r.id} name={r.fullName} value={r.branch} defaultBranch={r.defaultBranch} disabled={busy} onChange={(b) => void setBranch(r, b)} />
                    : <span className="small mono">{r.branch}</span>}
                </li>
              ))}
              {connection.repositories.length === 0 && <li className="small muted">No repository selected yet.</li>}
            </ul>
          )}

          {connection.repo && (
            <>
              <h3 className="overline hub-title">Who may use it</h3>
              {people.length === 0 && <p className="small muted">Hire an employee first.</p>}
              <ul className="hub-people">{people.map((e) => <li key={e.id}><GitHubAccess employee={e} github={github} /></li>)}</ul>
            </>
          )}
          {canChange && <DisconnectRow name="GitHub" warning="Uswah forgets the connection and every employee loses access. Issues already created stay on GitHub." busy={busy} onDisconnect={() => void disconnect()} />}
        </>
      )}
    </Modal>
  );
}
