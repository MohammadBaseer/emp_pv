"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { LuCheck, LuChevronsUpDown, LuPlus, LuSearch, LuSparkles } from "react-icons/lu";
import { Modal } from "@/components/ui";
import { plural } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { Workspace } from "@/lib/types";
import { createProject } from "@/lib/workspace";

/** The sidebar header: shows the current project and opens a dialog to switch or create one. */
export function ProjectSwitcher({ projectId, name, caption, workspaces }: { projectId: string; name: string; caption: string; workspaces: Workspace[] }) {
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []); // stable, so the modal does not move focus while typing
  return (
    <>
      <button className="brand-switch" aria-label={`Switch project. Current: ${name}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <span className="brand-logo"><LuSparkles size={20} /></span>
        <span className="brand-text">
          <span className="brand-name">{name}</span>
          <span className="overline">{caption}</span>
        </span>
        <LuChevronsUpDown className="brand-text faint" />
      </button>
      {open && <SwitcherDialog projectId={projectId} workspaces={workspaces} onClose={close} />}
    </>
  );
}

function SwitcherDialog({ projectId, workspaces, onClose }: { projectId: string; workspaces: Workspace[]; onClose: () => void }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [creatingIn, setCreatingIn] = useState<string>();
  const q = query.trim().toLowerCase();
  // A match on the organization name shows all of its projects.
  const shown = workspaces
    .map((w) => ({ ...w, projects: w.name.toLowerCase().includes(q) ? w.projects : w.projects.filter((p) => `${p.name} ${p.key}`.toLowerCase().includes(q)) }))
    .filter((w) => !q || w.projects.length > 0);
  const total = workspaces.reduce((n, w) => n + w.projects.length, 0);

  const open = (id: string) => {
    onClose();
    if (id !== projectId) router.push(routes.team(id));
  };

  return (
    <Modal title="Switch project" onClose={onClose}>
      <p className="small muted" style={{ marginTop: 0 }}>{plural(total, "project")} in {plural(workspaces.length, "organization")}</p>
      <div className="search">
        <LuSearch />
        <input
          className="input" placeholder="Search projects" aria-label="Search projects" value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => { const first = shown[0]?.projects[0]; if (e.key === "Enter" && q && first) open(first.id); }}
        />
      </div>
      <div className="switcher-list">
        {shown.length === 0 && <p className="muted">No projects match “{query}”.</p>}
        {shown.map((w) => (
          <section key={w.id} aria-label={w.name}>
            <h3 className="overline">{w.name}</h3>
            {w.projects.map((p) => (
              <button key={p.id} className={clsx("switcher-item", p.id === projectId && "current")} aria-current={p.id === projectId || undefined} onClick={() => open(p.id)}>
                <span className="switcher-tile" aria-hidden>{p.name[0]?.toUpperCase()}</span>
                <span className="switcher-name">{p.name}<span className="small faint">{p.key}</span></span>
                {p.id === projectId && <LuCheck aria-label="Current project" />}
              </button>
            ))}
            {w.canCreate && (creatingIn === w.id
              ? <NewProject orgId={w.id} onCancel={() => setCreatingIn(undefined)} onCreated={open} />
              : (
                <button className="switcher-item" onClick={() => setCreatingIn(w.id)}>
                  <span className="switcher-tile add" aria-hidden><LuPlus /></span>
                  <span className="switcher-name">New project</span>
                </button>
              ))}
          </section>
        ))}
      </div>
      <p className="small" style={{ marginBottom: 0 }}><Link className="faint" href={routes.team("northstar")}>Look around the demo</Link></p>
    </Modal>
  );
}

function NewProject({ orgId, onCancel, onCreated }: { orgId: string; onCancel: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (busy) return;
    if (!name.trim()) return setError("Enter a project name.");
    setError("");
    setBusy(true);
    try {
      onCreated((await createProject(orgId, name.trim())).id);
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  };

  return (
    <form className="stack switcher-form" onSubmit={(e) => { e.preventDefault(); void create(); }} noValidate>
      <div className="field"><label htmlFor="new-project">Project name</label><input id="new-project" className="input" autoFocus maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>
      {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
      <div className="row">
        <button className="btn btn-primary btn-sm" type="submit" disabled={busy}>Create project</button>
        <button className="btn btn-ghost btn-sm" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
