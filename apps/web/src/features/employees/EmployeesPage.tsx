"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { FaSlack } from "react-icons/fa";
import { SiFacebook, SiGitlab, SiGmail, SiInstagram, SiGooglecalendar, SiGoogledrive, SiGooglesheets, SiLinear, SiNotion } from "react-icons/si";
import { SiGithub } from "react-icons/si";
import { LuArchive, LuPlus, LuSearch, LuUsers } from "react-icons/lu";
import { AppTile, Avatar, ConfirmDialog, EmptyState, PageHeader, StatusLabel, TimeAgo, toast } from "@/components/ui";
import { money, plural } from "@/lib/format";
import { routes } from "@/lib/routes";
import { useGitHub } from "@/features/tools/useGitHub";
import { useSlack } from "@/features/tools/useSlack";
import { useLinear } from "@/features/tools/useLinear";
import { useGitLab } from "@/features/tools/useGitLab";
import { useMeta } from "@/features/tools/useMeta";
import { useNotion } from "@/features/tools/useNotion";
import { grantOf, useIntegrations } from "@/features/tools/useIntegrations";
import { grantsFor, OPEN } from "./shared";
import { actions, DEMO_PROJECT_ID, useAppState } from "@/lib/store";
import type { EmployeeStatus } from "@/lib/types";

type Filter = "all" | EmployeeStatus;

export function EmployeesPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [showSubagents, setShowSubagents] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  // Real workspaces only; the demo shows its own simulated tools.
  const github = useGitHub().connection;
  const slack = useSlack().connection;
  const linear = useLinear().connection;
  const gitlab = useGitLab().connection;
  const facebook = useMeta("facebook").connection;
  const instagram = useMeta("instagram").connection;
  const notion = useNotion().connection;
  const hub = useIntegrations().hub;

  const teammates = state.employees.filter((e) => e.kind === "teammate");
  const fired = teammates.filter((e) => e.status === "fired").length;
  const openChats = state.conversations.filter((c) => !c.archived).length;
  const rows = useMemo(
    () => state.employees
      .filter((e) => showSubagents || e.kind === "teammate")
      .filter((e) => filter === "all" || e.status === filter)
      .filter((e) => !q || `${e.name} ${e.title}`.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => Number(a.status === "fired") - Number(b.status === "fired")),
    [state.employees, showSubagents, filter, q],
  );

  return (
    <>
      <PageHeader
        crumb={`${state.project.name} / AI employees`}
        title="Your people. Their context."
        subtitle="Roles, activity and the knowledge that stays with each teammate."
        actions={
          <>
            <button className="btn btn-secondary" disabled={!openChats} onClick={() => setConfirmArchive(true)}><LuArchive /> Archive all chats ({openChats})</button>
            <span className="pill">{plural(teammates.length - fired, "teammate")} · {fired} fired</span>
            <Link href={routes.hire(projectId)} className="btn btn-primary"><LuPlus /> Hire employee</Link>
          </>
        }
      />
      <div className="row" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        <div className="search" style={{ width: 280 }}>
          <LuSearch />
          <input className="input" placeholder="Search employees" aria-label="Search employees" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="chip-group" role="group" aria-label="Filter by status">
          {(["all", "active", "paused", "fired"] as Filter[]).map((f) => (
            <button key={f} className="chip" aria-pressed={filter === f} onClick={() => setFilter(f)}>{f[0].toUpperCase() + f.slice(1)}</button>
          ))}
        </div>
        <label className="row small muted" style={{ marginLeft: "auto", gap: 8 }}>
          <input type="checkbox" checked={showSubagents} onChange={(e) => setShowSubagents(e.target.checked)} /> Show subagents
        </label>
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        {rows.length === 0 ? (
          <EmptyState icon={<LuUsers />} title="No employees match" body="Try a different search or filter." />
        ) : (
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Title</th><th>Last worked</th><th>Activity signal</th><th>Tools</th><th>Spend</th><th>Open tasks</th><th><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const tools = grantsFor(state, e.id).map((g) => state.integrations.find((i) => i.id === g.integrationId)!);
                const allTools = state.grants.filter((g) => g.employeeId === e.id).map((g) => state.integrations.find((i) => i.id === g.integrationId)!);
                const shown = e.status === "fired" ? allTools : tools;
                const level = e.status === "fired" ? undefined : github?.access.find((a) => a.employeeId === e.id)?.level;
                const active = e.status !== "fired";
                const calendarLevel = active ? grantOf(hub, e.id, "calendar")?.level : undefined;
                const driveOn = active && !!grantOf(hub, e.id, "drive")?.scope.driveFolderId;
                const sheetsOn = active && !!grantOf(hub, e.id, "sheets")?.scope.sheetId;
                const mail = active ? grantOf(hub, e.id, "gmail")?.level : undefined;
                const gmailLevel = mail && (mail === "write" ? "send" : "read");
                const notionLevel = e.status === "fired" ? undefined : notion?.access.find((a) => a.employeeId === e.id)?.level;
                const gitlabLevel = e.status === "fired" ? undefined : gitlab?.access.find((a) => a.employeeId === e.id)?.level;
                const facebookLevel = e.status === "fired" ? undefined : facebook?.access.find((a) => a.employeeId === e.id)?.level;
                const instagramLevel = e.status === "fired" ? undefined : instagram?.access.find((a) => a.employeeId === e.id)?.level;
                const linearLevel = e.status === "fired" ? undefined : linear?.access.find((a) => a.employeeId === e.id)?.level;
                const slackLevel = e.status === "fired" ? undefined : slack?.access.find((a) => a.employeeId === e.id)?.level;
                const open = state.tasks.filter((t) => t.assigneeId === e.id && OPEN.includes(t.status)).length;
                return (
                  <tr key={e.id} className={e.status === "fired" ? "dim" : undefined} data-testid={`employee-row-${e.id}`}>
                    <td><div className="row" style={{ gap: 14 }}><Avatar employee={e} size={42} /><strong style={{ color: e.status === "fired" ? undefined : "var(--text-strong)" }}>{e.name}</strong></div></td>
                    <td>{e.title}</td>
                    <td>
                      {e.status === "fired" ? "Fired" : e.status === "paused" ? "Paused" : <TimeAgo at={e.lastWorkedAt} />}
                      <div className="small faint">{e.status === "fired" ? "Not on the org chart" : e.focus || e.specialty}</div>
                    </td>
                    <td><StatusLabel employee={e} /></td>
                    <td>
                      <div className="tile-stack">
                        {shown.slice(0, 4).map((i) => <AppTile key={i.id} integration={i} size="sm" />)}
                        {shown.length > 4 && <span className="small muted">+{shown.length - 4}</span>}
                        {level && (
                          <span role="img" aria-label={level === "code" ? "GitHub: code and pull requests" : level === "write" ? "GitHub: read and write" : "GitHub: read"} title={level === "code" ? "GitHub: code and pull requests" : level === "write" ? "GitHub: read and write" : "GitHub: read"}>
                            <SiGithub size={20} aria-hidden />
                          </span>
                        )}
                        {slackLevel && (
                          <span role="img" aria-label={slackLevel === "post" ? "Slack: read and draft messages" : "Slack: read"} title={slackLevel === "post" ? "Slack: read and draft messages" : "Slack: read"}>
                            <FaSlack size={20} aria-hidden />
                          </span>
                        )}
                        {gitlabLevel && (
                          <span role="img" aria-label={gitlabLevel === "write" ? "GitLab: read and draft issues" : "GitLab: read"} title={gitlabLevel === "write" ? "GitLab: read and draft issues" : "GitLab: read"}>
                            <SiGitlab size={20} aria-hidden />
                          </span>
                        )}
                        {facebookLevel && (
                          <span role="img" aria-label={facebookLevel === "write" ? "Facebook: read and draft posts" : "Facebook: read"} title={facebookLevel === "write" ? "Facebook: read and draft posts" : "Facebook: read"}>
                            <SiFacebook size={20} aria-hidden />
                          </span>
                        )}
                        {instagramLevel && (
                          <span role="img" aria-label={instagramLevel === "write" ? "Instagram: read and draft posts" : "Instagram: read"} title={instagramLevel === "write" ? "Instagram: read and draft posts" : "Instagram: read"}>
                            <SiInstagram size={20} aria-hidden />
                          </span>
                        )}
                        {linearLevel && (
                          <span role="img" aria-label={linearLevel === "write" ? "Linear: read and draft issues" : "Linear: read"} title={linearLevel === "write" ? "Linear: read and draft issues" : "Linear: read"}>
                            <SiLinear size={20} aria-hidden />
                          </span>
                        )}
                        {notionLevel && (
                          <span role="img" aria-label={notionLevel === "write" ? "Notion: read and draft pages" : "Notion: read"} title={notionLevel === "write" ? "Notion: read and draft pages" : "Notion: read"}>
                            <SiNotion size={20} aria-hidden />
                          </span>
                        )}
                        {gmailLevel && (
                          <span role="img" aria-label={gmailLevel === "send" ? "Gmail: read and draft emails" : "Gmail: read"} title={gmailLevel === "send" ? "Gmail: read and draft emails" : "Gmail: read"}>
                            <SiGmail size={20} aria-hidden />
                          </span>
                        )}
                        {calendarLevel && (
                          <span role="img" aria-label={calendarLevel === "write" ? "Calendar: read and draft events" : "Calendar: read"} title={calendarLevel === "write" ? "Calendar: read and draft events" : "Calendar: read"}>
                            <SiGooglecalendar size={20} aria-hidden />
                          </span>
                        )}
                        {driveOn && (
                          <span role="img" aria-label="Drive: read a folder" title="Drive: read a folder">
                            <SiGoogledrive size={20} aria-hidden />
                          </span>
                        )}
                        {sheetsOn && (
                          <span role="img" aria-label="Sheets: one spreadsheet" title="Sheets: one spreadsheet">
                            <SiGooglesheets size={20} aria-hidden />
                          </span>
                        )}
                        {shown.length === 0 && !level && !slackLevel && !linearLevel && !gitlabLevel && !facebookLevel && !instagramLevel && !notionLevel && !gmailLevel && !calendarLevel && !driveOn && !sheetsOn && <span className="small faint">None</span>}
                      </div>
                    </td>
                    <td className="small">{money(e.spentCents)} <span className="faint">/ {money(e.monthlyBudgetCents)}</span></td>
                    <td>{open}</td>
                    <td><Link className="btn btn-secondary btn-sm" href={routes.employee(projectId, e.id)}>Details</Link></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <p className="table-foot">{state.project.id === DEMO_PROJECT_ID ? "Demo data · Activity is simulated · Changes are saved in this browser." : "Employees are saved in the database · Activity and spend are not connected yet."}</p>
      {confirmArchive && (
        <ConfirmDialog
          title={`Archive all ${openChats} chats?`}
          body="Every employee gets a fresh start. Archived chats stay readable in each profile's chat history."
          confirmLabel="Archive all"
          onCancel={() => setConfirmArchive(false)}
          onConfirm={() => { actions.archiveAllChats(); setConfirmArchive(false); toast("All chats archived"); }}
        />
      )}
    </>
  );
}
