"use client";

import { useEffect, useState } from "react";
import { LuGitBranch } from "react-icons/lu";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";

interface Available { id: number; fullName: string; owner: string; private: boolean; description: string | null; defaultBranch: string; hasIssues: boolean }
export interface Choice { id: number; branch: string }

export const Visibility = ({ isPrivate }: { isPrivate: boolean }) => <span className={isPrivate ? "badge warning" : "badge"}>{isPrivate ? "Private" : "Public"}</span>;

/** The branches of one repository, loaded when shown. */
export function BranchSelect({ url, repoId, name, value, defaultBranch, disabled, onChange }: {
  url: string; repoId: number; name: string; value: string; defaultBranch: string; disabled?: boolean; onChange: (branch: string) => void;
}) {
  const [branches, setBranches] = useState<string[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    api<{ data: string[] }>(`${url}/repositories/${repoId}/branches`).then((r) => setBranches(r.data), (e: Error) => setError(e.message));
  }, [url, repoId]);
  const options = [...new Set([value, defaultBranch, ...(branches ?? [])])];
  return (
    <span className="row small" style={{ gap: 6, flexWrap: "wrap" }}>
      <LuGitBranch aria-hidden />
      <select className="select" style={{ width: "auto", maxWidth: "100%" }} aria-label={`Branch for ${name}`} value={value} disabled={disabled || (!branches && !error)} onChange={(e) => onChange(e.target.value)}>
        {options.map((b) => <option key={b} value={b}>{b}{b === defaultBranch ? " (default)" : ""}</option>)}
      </select>
      {!branches && !error && <span className="faint">Loading branches…</span>}
      {error && <span className="error-text">{error}</span>}
    </span>
  );
}

/** Choose which of the authorized repositories this project uses. */
export function RepositoryPicker({ url, selected, onSaved, onCancel }: { url: string; selected: Choice[]; onSaved: () => void; onCancel?: () => void }) {
  const [available, setAvailable] = useState<Available[]>();
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("all");
  const [chosen, setChosen] = useState(() => new Map(selected.map((s) => [s.id, s.branch])));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ data: Available[] }>(`${url}/available`).then((r) => setAvailable(r.data), (e: Error) => setError(e.message));
  }, [url]);

  const choose = (id: number, branch: string | null) => setChosen((current) => {
    const next = new Map(current);
    if (branch === null) next.delete(id); else next.set(id, branch);
    return next;
  });
  const save = async () => {
    setBusy(true);
    setError("");
    // Anything no longer available is left out.
    const repositories = [...chosen].filter(([id]) => available!.some((r) => r.id === id)).map(([id, branch]) => ({ id, branch }));
    try {
      await api(`${url}/repositories`, "PUT", { repositories });
      toast("Repositories saved");
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  const q = search.trim().toLowerCase();
  const shown = available?.filter((r) => (!q || `${r.fullName} ${r.description ?? ""}`.toLowerCase().includes(q)) && (filter === "all" || r.private === (filter === "private")));

  return (
    <div className="stack" data-testid="repo-picker">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <input className="input" style={{ flex: "1 1 200px", width: "auto" }} aria-label="Search repositories" placeholder="Search repositories" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="select" style={{ width: "auto" }} aria-label="Filter by visibility" value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All</option>
          <option value="public">Public</option>
          <option value="private">Private</option>
        </select>
      </div>
      {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      {!available && !error && <p className="muted small">Loading repositories…</p>}
      {available?.length === 0 && <p className="muted small">No repositories are authorized yet. Add some on GitHub, then reconnect.</p>}
      {!!available?.length && shown?.length === 0 && <p className="muted small">Nothing matches your search.</p>}
      <div style={{ maxHeight: 420, overflowY: "auto" }}>
        {shown?.map((r) => (
          <div key={r.id} className="list-row" style={{ alignItems: "flex-start", flexWrap: "wrap" }}>
            <input type="checkbox" aria-label={r.fullName} checked={chosen.has(r.id)} disabled={!r.hasIssues} onChange={(e) => choose(r.id, e.target.checked ? r.defaultBranch : null)} />
            <div style={{ flex: "1 1 200px", minWidth: 0 }}>
              <div className="row" style={{ flexWrap: "wrap" }}><strong>{r.fullName}</strong><Visibility isPrivate={r.private} /></div>
              <div className="small muted">Owner: {r.owner}{r.description ? ` · ${r.description}` : ""}</div>
              {!r.hasIssues && <div className="small faint">Issues are turned off, so it cannot be selected.</div>}
            </div>
            {chosen.has(r.id) && <BranchSelect url={url} repoId={r.id} name={r.fullName} value={chosen.get(r.id)!} defaultBranch={r.defaultBranch} onChange={(b) => choose(r.id, b)} />}
          </div>
        ))}
      </div>
      <div className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
        <span className="small muted">{chosen.size} selected</span>
        <span className="spacer" />
        {onCancel && <button className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>}
        <button className="btn btn-primary btn-sm" disabled={busy || !available || chosen.size === 0} onClick={save}>{busy ? "Saving…" : "Save selection"}</button>
      </div>
    </div>
  );
}
