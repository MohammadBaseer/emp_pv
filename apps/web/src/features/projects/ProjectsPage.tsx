"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LuArchive, LuArchiveRestore, LuFolders, LuPencil } from "react-icons/lu";
import { ConfirmDialog, EmptyState, PageHeader, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { useAppState } from "@/lib/store";
import { canCreateProjects, findWorkspace, isDemo, listProjects, type ApiProject, type Org } from "@/lib/workspace";

/** The projects of the open project's organization: rename, archive and restore. */
export function ProjectsPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const [org, setOrg] = useState<Org>();
  const [projects, setProjects] = useState<ApiProject[]>([]);
  const [loadError, setLoadError] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [archiving, setArchiving] = useState<ApiProject>();

  const load = useCallback(async () => {
    if (isDemo(projectId) || !orgId) return;
    try {
      const { me } = await findWorkspace();
      setOrg(me.organizations.find((o) => o.id === orgId));
      setProjects(await listProjects(orgId));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [projectId, orgId]);

  useEffect(() => { void load(); }, [load]);

  const canManage = !!org && canCreateProjects(org);

  /** Saves, then reloads the whole app so the sidebar and switcher show the change. */
  const save = async (id: string, change: { name?: string; archived?: boolean }) => {
    try {
      await api(`/orgs/${orgId}/projects/${id}`, "PATCH", change);
    } catch (e) {
      return toast((e as Error).message, "error");
    }
    // The open project cannot stay open once archived.
    window.location.assign(id === projectId && change.archived ? "/start" : window.location.pathname);
  };

  return (
    <>
      <PageHeader crumb={org ? `${org.name} / Projects` : "Projects"} title="Projects" subtitle="Archiving hides a project and stops new work in it. Nothing is deleted." />
      {loadError && <p className="error-text" role="alert">{loadError}</p>}
      {isDemo(projectId) && (
        <div className="card"><EmptyState icon={<LuFolders />} title="Projects belong to a real workspace" body="The demo project has no organization. Open your own workspace to manage projects." action={<Link className="btn btn-primary" href="/start">Go to your workspace</Link>} /></div>
      )}
      {org && (
        <section className="card" aria-label="Projects">
          {projects.map((p) => (
            <div key={p.id} className="list-row" data-testid="project-row">
              {renaming?.id === p.id ? (
                <form className="row" style={{ flex: 1 }} onSubmit={(e) => { e.preventDefault(); if (renaming.name.trim()) void save(p.id, { name: renaming.name.trim() }); }}>
                  <input className="input" aria-label="New project name" autoFocus maxLength={100} value={renaming.name} onChange={(e) => setRenaming({ id: p.id, name: e.target.value })} />
                  <button className="btn btn-primary btn-sm" type="submit">Save</button>
                  <button className="btn btn-ghost btn-sm" type="button" onClick={() => setRenaming(undefined)}>Cancel</button>
                </form>
              ) : (
                <span style={{ flex: 1 }}><strong>{p.name}</strong> <span className="small faint">{p.key}</span></span>
              )}
              {p.archivedAt && <span className="badge">Archived</span>}
              {canManage && renaming?.id !== p.id && (
                <>
                  <button className="btn btn-ghost btn-sm" aria-label={`Rename ${p.name}`} onClick={() => setRenaming({ id: p.id, name: p.name })}><LuPencil /></button>
                  {p.archivedAt
                    ? <button className="btn btn-ghost btn-sm" aria-label={`Restore ${p.name}`} onClick={() => void save(p.id, { archived: false })}><LuArchiveRestore /></button>
                    : <button className="btn btn-ghost btn-sm" aria-label={`Archive ${p.name}`} onClick={() => setArchiving(p)}><LuArchive /></button>}
                </>
              )}
            </div>
          ))}
        </section>
      )}
      {archiving && (
        <ConfirmDialog
          title={`Archive ${archiving.name}?`}
          body="It disappears from the project list and its AI employees start no new work. You can restore it later."
          confirmLabel="Archive"
          danger
          onCancel={() => setArchiving(undefined)}
          onConfirm={() => { setArchiving(undefined); void save(archiving.id, { archived: true }); }}
        />
      )}
    </>
  );
}
