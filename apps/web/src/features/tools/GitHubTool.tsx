"use client";

import { useEffect, useState } from "react";
import { SiGithub } from "react-icons/si";
import { ConfirmDialog, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { useAppState } from "@/lib/store";
import { GitHubAccess } from "./GitHubAccess";
import { BranchSelect, RepositoryPicker, Visibility } from "./GitHubRepositories";
import { useGitHub, type SelectedRepo } from "./useGitHub";

/** What the API's callback reports after the visit to GitHub. */
const OUTCOMES: Record<string, { ok: boolean; text: string }> = {
  connected: { ok: true, text: "GitHub authorized." },
  cancelled: { ok: false, text: "Authorization was cancelled on GitHub. Nothing changed." },
  error: { ok: false, text: "GitHub did not complete the sign-in. Please try again." },
  invalid: { ok: false, text: "That authorization link was invalid or too old. Please start again." },
  app_ready: { ok: true, text: "GitHub is set up on this server. Now connect this project." },
};

/** The one real tool so far: the project's GitHub, for reading and drafting issues. */
export function GitHubTool() {
  const state = useAppState();
  const github = useGitHub();
  const { projectId, url, connection, canChange, platformAdmin, error, setError, reload } = github;
  const [outcome, setOutcome] = useState<{ ok: boolean; text: string }>();
  const [checked, setChecked] = useState<{ ok: boolean; message: string }>();
  const [picking, setPicking] = useState(false);
  const [organization, setOrganization] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  useEffect(() => {
    // Read once, then removed so that a reload does not repeat it.
    const query = new URLSearchParams(window.location.search);
    const result = OUTCOMES[query.get("github") ?? ""];
    if (!result) return;
    window.history.replaceState(null, "", window.location.pathname);
    setOutcome(result);
  }, []);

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
    setChecked(undefined);
    setOutcome(undefined);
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
    setChecked(await api<{ ok: boolean; message: string }>(`${url}/check`, "POST"));
    reload();
  });
  const disconnect = () => run(async () => {
    setConfirm(false);
    await api(url, "DELETE");
    setPicking(false);
    changed();
    toast("GitHub disconnected");
  });
  const setBranch = (repo: SelectedRepo, branch: string) => run(async () => {
    const repositories = connection!.repositories.map((r) => ({ id: r.id, branch: r.id === repo.id ? branch : r.branch }));
    await api(`${url}/repositories`, "PUT", { repositories });
    changed();
    toast("Branch saved");
  });

  const connected = connection?.connected;
  const people = state.employees.filter((e) => e.status !== "fired");
  const choosing = !!connected && canChange && (picking || connection!.repositories.length === 0);

  return (
    <div className="stack" style={{ maxWidth: 860 }}>
      <div className="card card-pad stack" data-testid="github-tool">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <SiGithub size={22} aria-hidden />
          <strong>GitHub</strong>
          <span className="spacer" />
          {connection && (
            <span className={connection.status === "revoked" ? "badge danger" : connected ? "badge success" : "badge"}>
              {connection.status === "revoked" ? "Needs reconnecting" : connected ? "Connected" : "Not connected"}
            </span>
          )}
        </div>
        <p className="small muted" style={{ margin: 0 }}>One connection for the project. Admins choose which employees may use it. Issues and pull requests are created only after an admin or owner approves.</p>
        {outcome && <p className={outcome.ok ? "small" : "error-text"} role="status" style={{ margin: 0 }}>{outcome.text}</p>}
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        {!connection && !error && <p className="muted small">Loading…</p>}

        {connection && !connection.appAvailable && (platformAdmin ? (
          <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>Set up GitHub once for this server. You confirm on github.com; there are no keys to copy.</p>
            <div className="field">
              <label htmlFor="gh-org">GitHub organization (optional)</label>
              <input id="gh-org" className="input" placeholder="Leave empty to use your own account" value={organization} onChange={(e) => setOrganization(e.target.value)} />
            </div>
            <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={setUp}><SiGithub aria-hidden /> Set up GitHub</button>
          </div>
        ) : <p className="small muted" style={{ margin: 0 }}>GitHub is not set up on this server yet. Ask the platform admin.</p>)}

        {connection?.appAvailable && !connected && (canChange ? (
          <>
            <button className="btn btn-primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => visitGitHub("url")}><SiGithub aria-hidden /> Connect GitHub</button>
            <p className="small faint" style={{ margin: 0 }}>You sign in and choose what to share on github.com. Uswah never sees your password.</p>
          </>
        ) : <p className="small muted" style={{ margin: 0 }}>An admin or owner can connect GitHub.</p>)}

        {connection && connected && (
          <>
            {connection.accounts.map((a) => (
              <div key={a.login} className="row">
                <img src={a.avatarUrl} alt="" width={32} height={32} style={{ borderRadius: "50%", background: "var(--bg-muted)" }} referrerPolicy="no-referrer" />
                <strong>{a.login}</strong>
              </div>
            ))}
            <div className="small faint" suppressHydrationWarning>
              Connected {formatDate(Date.parse(connection.connectedAt!))}
              {connection.lastSyncedAt && ` · Last synced ${formatDateTime(Date.parse(connection.lastSyncedAt))}`}
            </div>

            {!choosing && connection.repositories.map((r) => (
              <div key={r.id} className="list-row" style={{ flexWrap: "wrap" }} data-testid={`github-repo-${r.fullName}`}>
                <div style={{ flex: "1 1 220px", minWidth: 0 }}>
                  <div className="row" style={{ flexWrap: "wrap" }}>
                    <strong>{r.fullName}</strong><Visibility isPrivate={r.private} />
                    {r.fullName === connection.repo && <span className="badge primary">Project repository</span>}
                  </div>
                  <a className="link-btn small" href={r.url} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>{r.url}</a>
                </div>
                {canChange
                  ? <BranchSelect url={url} repoId={r.id} name={r.fullName} value={r.branch} defaultBranch={r.defaultBranch} disabled={busy} onChange={(b) => setBranch(r, b)} />
                  : <span className="small mono">{r.branch}</span>}
              </div>
            ))}
            {!choosing && connection.repositories.length === 0 && <p className="small muted">No repository selected yet.</p>}
            {choosing && (
              <RepositoryPicker url={url} selected={connection.repositories} onCancel={connection.repositories.length ? () => setPicking(false) : undefined}
                onSaved={() => { setPicking(false); changed(); }} />
            )}

            {canChange && (
              <div className="row" style={{ flexWrap: "wrap" }}>
                <button className="btn btn-secondary btn-sm" disabled={busy} onClick={check}>Check connection</button>
                {!choosing && <button className="btn btn-secondary btn-sm" onClick={() => setPicking(true)}>Change repositories</button>}
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => visitGitHub("installUrl")}>Edit access on GitHub</button>
                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => visitGitHub("url")}>Reconnect</button>
                <span className="spacer" />
                <button className="btn btn-ghost btn-sm" onClick={() => setConfirm(true)}>Disconnect</button>
              </div>
            )}
            {checked && <p className={checked.ok ? "small muted" : "error-text"} role="status" style={{ margin: 0 }}>{checked.message}</p>}
          </>
        )}
        {confirm && (
          <ConfirmDialog title="Disconnect GitHub?" confirmLabel="Disconnect" danger onCancel={() => setConfirm(false)} onConfirm={disconnect}
            body="Uswah forgets the connection and removes it from every employee. Issues already created stay on GitHub. To remove the app itself, uninstall it in your GitHub settings." />
        )}
      </div>

      {connection?.repo && (
        <>
          <h2 className="overline" style={{ margin: "12px 0 0" }}>Employee access</h2>
          {people.length === 0 ? <p className="small muted">Hire an employee first.</p> : (
            <div className="tool-grid">{people.map((e) => <GitHubAccess key={e.id} employee={e} github={github} />)}</div>
          )}
        </>
      )}
    </div>
  );
}
