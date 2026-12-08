"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LuBuilding2 } from "react-icons/lu";
import { EmptyState, PageHeader, toast } from "@/components/ui";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import { routes } from "@/lib/routes";
import { useAppState } from "@/lib/store";
import { isDemo } from "@/lib/workspace";

interface Totals {
  members: number;
  projects: { active: number; archived: number };
  employees: { active: number; paused: number };
  openTasks: number;
  pendingApprovals: number;
  runs: { today: number; dailyLimit: number; month: number };
  spentThisMonthCents: number;
}
interface Entry { id: string; actorEmail: string; action: string; details: Record<string, string>; createdAt: string }

const PAGE = 50;
const ACTIONS: Record<string, string> = {
  "organization.renamed": "Renamed the organization",
  "member.joined": "Joined",
  "member.role_changed": "Changed a role",
  "member.removed": "Removed a member",
  "member.left": "Left",
  "project.renamed": "Renamed a project",
  "project.archived": "Archived a project",
  "project.restored": "Restored a project",
  "project.stopped": "Stopped all AI employees",
  "project.resumed": "Let AI employees work again",
  "project.brief_changed": "Changed a project brief",
};
const TABS = { overview: "Overview", history: "History", settings: "Settings" };
type Tab = keyof typeof TABS;

/** The open project's organization: numbers for everyone, history and name for admins. */
export function OrganizationPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const [org, setOrg] = useState<Me["organizations"][number]>();
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");

  useEffect(() => {
    if (isDemo(projectId) || !orgId) return;
    api<Me>("/me").then((me) => setOrg(me.organizations.find((o) => o.id === orgId)), (e: Error) => setError(e.message));
  }, [projectId, orgId]);

  const manages = !!org && ROLE_RANK[org.role] >= ROLE_RANK.admin;

  return (
    <>
      <PageHeader crumb={org ? org.name : "Organization"} title="Organization" subtitle="How your organization is doing, and what changed." />
      {error && <p className="error-text" role="alert">{error}</p>}
      {isDemo(projectId) && (
        <div className="card"><EmptyState icon={<LuBuilding2 />} title="This belongs to a real workspace" body="The demo project has no organization. Open your own workspace to see yours." action={<Link className="btn btn-primary" href="/start">Go to your workspace</Link>} /></div>
      )}
      {org && manages && (
        <div className="tabs" role="tablist" aria-label="Organization sections">
          {(Object.keys(TABS) as Tab[]).map((key) => (
            <button key={key} className="tab" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>{TABS[key]}</button>
          ))}
        </div>
      )}
      {org && tab === "overview" && <Overview orgId={org.id} projectId={projectId} />}
      {org && tab === "history" && <History orgId={org.id} />}
      {org && tab === "settings" && <Settings org={org} />}
    </>
  );
}

function Overview({ orgId, projectId }: { orgId: string; projectId: string }) {
  const [totals, setTotals] = useState<Totals>();
  const [error, setError] = useState("");
  useEffect(() => { api<Totals>(`/orgs/${orgId}/overview`).then(setTotals, (e: Error) => setError(e.message)); }, [orgId]);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!totals) return <p className="muted small">Loading…</p>;
  const cards = [
    { label: "Members", value: totals.members, note: "people", href: routes.members(projectId) },
    { label: "Projects", value: totals.projects.active, note: `${totals.projects.archived} archived`, href: routes.projects(projectId) },
    { label: "AI employees", value: totals.employees.active, note: `${totals.employees.paused} paused` },
    { label: "Open tasks", value: totals.openTasks, note: "in all projects" },
    { label: "Waiting for approval", value: totals.pendingApprovals, note: "in all projects" },
    { label: "AI runs today", value: totals.runs.today, note: `of ${totals.runs.dailyLimit} per day` },
    { label: "AI runs this month", value: totals.runs.month, note: "UTC month" },
    { label: "AI cost this month", value: `$${(totals.spentThisMonthCents / 100).toFixed(2)}`, note: "estimate from list prices" },
  ];
  return (
    <div className="grid grid-4">
      {cards.map((c) => {
        const body = (
          <>
            <div className="overline">{c.label}</div>
            <div style={{ fontSize: 32, fontWeight: 700, color: "var(--text-strong)" }}>{c.value}</div>
            <div className="small faint">{c.note}</div>
          </>
        );
        return c.href
          ? <Link key={c.label} className="card card-pad" data-testid="org-total" href={c.href}>{body}</Link>
          : <div key={c.label} className="card card-pad" data-testid="org-total">{body}</div>;
      })}
    </div>
  );
}

function History({ orgId }: { orgId: string }) {
  const [entries, setEntries] = useState<Entry[]>();
  const [more, setMore] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (before?: string) => {
    try {
      const query = new URLSearchParams({ limit: String(PAGE), ...(before && { before }) });
      const { data } = await api<{ data: Entry[] }>(`/orgs/${orgId}/audit-log?${query}`);
      setEntries((current) => (before ? [...(current ?? []), ...data] : data));
      setMore(data.length === PAGE);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [orgId]);
  useEffect(() => { void load(); }, [load]);

  return (
    <section className="card" aria-label="History" style={{ overflowX: "auto" }}>
      {error && <p className="error-text card-pad" role="alert">{error}</p>}
      {!entries && !error && <p className="muted small card-pad">Loading…</p>}
      {entries?.length === 0 && <p className="muted small card-pad">Changes to members, projects and the organization appear here.</p>}
      {!!entries?.length && (
        <table className="table">
          <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id} data-testid="history-row">
                <td className="small" suppressHydrationWarning>{formatDateTime(Date.parse(e.createdAt))}</td>
                <td>{e.actorEmail}</td>
                <td>{ACTIONS[e.action] ?? e.action}</td>
                <td className="small muted">{Object.values(e.details).join(" · ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {more && <div className="card-pad"><button className="btn btn-secondary btn-sm" onClick={() => void load(entries!.at(-1)!.createdAt)}>Load older</button></div>}
    </section>
  );
}

function Settings({ org }: { org: Me["organizations"][number] }) {
  const [name, setName] = useState(org.name);
  const [error, setError] = useState("");

  const save = async () => {
    if (!name.trim()) return setError("Enter a name.");
    setError("");
    try {
      await api(`/orgs/${org.id}`, "PATCH", { name: name.trim() });
    } catch (e) {
      return setError((e as Error).message);
    }
    toast("Saved");
    // So that the sidebar and project switcher show the new name.
    window.location.reload();
  };

  return (
    <section className="card card-pad stack" style={{ maxWidth: 460 }} aria-label="Organization settings">
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void save(); }} noValidate>
        <div className="field"><label htmlFor="organization-name">Organization name</label><input id="organization-name" className="input" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="small faint">Web name: {org.slug} (cannot be changed)</div>
        {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
        <button className="btn btn-primary" type="submit">Save name</button>
      </form>
    </section>
  );
}
