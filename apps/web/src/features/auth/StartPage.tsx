"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { routes } from "@/lib/routes";
import { canCreateProjects, createProject, findWorkspace, LAST_PROJECT_KEY, listProjects, type ApiProject, type Org } from "@/lib/workspace";

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "org";

/** Opens the user's last project, or asks for the names needed to create one. */
export function StartPage() {
  const router = useRouter();
  const [setup, setSetup] = useState<{ org?: Org }>();
  const [orgName, setOrgName] = useState("");
  const [projectName, setProjectName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [archived, setArchived] = useState<ApiProject[]>([]);

  useEffect(() => {
    let cancelled = false;
    findWorkspace().then(
      ({ me, projects }) => {
        if (cancelled) return;
        const last = localStorage.getItem(LAST_PROJECT_KEY);
        // After accepting an invitation, `?org=` names the organization to open.
        const wanted = me.organizations.find((o) => o.id === new URLSearchParams(window.location.search).get("org"));
        const choices = wanted ? projects.filter((p) => p.org.id === wanted.id) : projects;
        if (choices.length) router.replace(routes.team((choices.find((p) => p.id === last) ?? choices[0]).id));
        else {
          const org = wanted ?? me.organizations[0];
          setSetup({ org });
          // With every project archived, this is where one is brought back.
          if (org && canCreateProjects(org)) {
            listProjects(org.id).then((all) => !cancelled && setArchived(all.filter((p) => p.archivedAt)), () => {});
          }
        }
      },
      (e: Error) => !cancelled && setError(e.message),
    );
    return () => { cancelled = true; };
  }, [router]);

  const create = async () => {
    if ((!setup?.org && !orgName.trim()) || !projectName.trim()) return setError("Fill in every field.");
    setError("");
    setBusy(true);
    try {
      let org = setup?.org;
      if (!org) {
        const suffix = Math.random().toString(36).slice(2, 7); // slugs are unique across all organizations
        org = await api<Org>("/orgs", "POST", { name: orgName.trim(), slug: `${slugify(orgName)}-${suffix}` });
        setSetup({ org }); // a retry must not create a second organization
      }
      const project = await createProject(org.id, projectName.trim());
      router.push(routes.team(project.id));
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  };

  const restore = async (id: string) => {
    try {
      await api(`/orgs/${setup!.org!.id}/projects/${id}`, "PATCH", { archived: false });
      router.push(routes.team(id));
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <div className="auth-wrap">
      <div className="card card-pad auth-card" style={{ padding: 36 }}>
        {!setup ? <p className={error ? "error-text" : "muted"} role={error ? "alert" : undefined}>{error || "Loading your workspace…"}</p> : (
          <>
            <h1 style={{ margin: "0 0 6px", fontSize: 26, color: "var(--text-strong)" }}>Set up your workspace</h1>
            <p className="muted" style={{ marginTop: 0 }}>{setup.org ? `Add a first project to ${setup.org.name}.` : "Name your organization and first project."}</p>
            <form className="stack" onSubmit={(e) => { e.preventDefault(); void create(); }} noValidate>
              {!setup.org && <div className="field"><label htmlFor="org">Organization name</label><input id="org" className="input" maxLength={100} value={orgName} onChange={(e) => setOrgName(e.target.value)} /></div>}
              <div className="field"><label htmlFor="project">Project name</label><input id="project" className="input" maxLength={100} value={projectName} onChange={(e) => setProjectName(e.target.value)} /></div>
              {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
              <button className="btn btn-primary" type="submit" disabled={busy}>Create workspace</button>
              <Link className="small faint" style={{ textAlign: "center" }} href={routes.team("northstar")}>Or look around the demo</Link>
            </form>
            {archived.length > 0 && (
              <section className="stack" aria-label="Archived projects" style={{ marginTop: 18 }}>
                <div className="overline">Archived projects</div>
                {archived.map((p) => (
                  <button key={p.id} className="btn btn-secondary btn-sm" onClick={() => void restore(p.id)}>Restore {p.name}</button>
                ))}
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
