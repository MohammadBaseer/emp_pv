"use client";

import Link from "next/link";
import { useState } from "react";
import { LuChevronRight, LuCircleHelp, LuGitBranch, LuMessageSquare, LuPhone, LuPlus, LuUsers } from "react-icons/lu";
import { Avatar, EmptyState, Markdown, Modal, PageHeader, StatusLabel, toast } from "@/components/ui";
import { plural } from "@/lib/format";
import { openConversationWith } from "@/lib/open-conversation";
import { isDemo, saveBrief } from "@/lib/workspace";
import { routes } from "@/lib/routes";
import { orgRoots, reportsOf, subagentsOf } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import type { AppState, Employee } from "@/lib/types";

export function TeamPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const [briefOpen, setBriefOpen] = useState(false);
  const [editingBrief, setEditingBrief] = useState(false);
  const [briefDraft, setBriefDraft] = useState("");
  // Admins and owners write the brief; everyone else reads it. The demo is open to everyone.
  const canEditBrief = isDemo(projectId) || (state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.canCreate ?? false);
  const roots = orgRoots(state);
  const callable = state.employees.filter((e) => e.status === "active" && e.callable).length;
  const subagents = state.employees.filter((e) => e.kind === "subagent" && e.status !== "fired").length;

  return (
    <>
      <PageHeader
        crumb={`${state.project.name} / Sprint ${String(state.project.sprint).padStart(2, "0")}`}
        title="Great work starts with a great team."
        subtitle={`One shared mission. ${plural(callable, "teammate")} to talk to. A whole team behind them.`}
        actions={<button className="btn btn-secondary" onClick={() => setBriefOpen(true)}><LuCircleHelp /> Project brief</button>}
      />
      <hr className="divider" />
      <div className="row" style={{ marginBottom: 8 }}>
        <span className="overline row" style={{ gap: 10 }}><LuUsers size={18} /> {state.project.teamLabel}</span>
        <span className="small muted" style={{ marginLeft: "auto" }}>
          <span className="dot" style={{ display: "inline-block", marginRight: 6 }} />
          {plural(callable, "voice-enabled teammate")} · {plural(subagents, "specialist subagent")}
        </span>
      </div>

      {roots.length === 0 ? (
        <EmptyState icon={<LuUsers />} title="No teammates yet" body="Hire your first AI employee to start building your team." action={<Link className="btn btn-primary" href={routes.hire(projectId)}><LuPlus /> Hire your first teammate</Link>} />
      ) : (
        <div className="org" data-testid="org-chart">
          <div className="org-inner">
          {roots.length === 1 ? <OrgBranch employee={roots[0]} state={state} projectId={projectId} /> : (
            <div className="org-children" style={{ paddingTop: 0 }}>
              {roots.map((r) => <div key={r.id}><OrgBranch employee={r} state={state} projectId={projectId} /></div>)}
            </div>
          )}
          </div>
        </div>
      )}

      {briefOpen && (
        <Modal
          title="Project brief"
          wide
          onClose={() => { setBriefOpen(false); setEditingBrief(false); }}
          footer={editingBrief ? (
            <>
              <button className="btn btn-ghost" onClick={() => setEditingBrief(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={async () => {
                try {
                  await saveBrief(briefDraft);
                  setEditingBrief(false);
                  toast("Project brief saved");
                } catch (error) {
                  toast((error as Error).message, "error");
                }
              }}>Save brief</button>
            </>
          ) : canEditBrief ? (
            <button className="btn btn-secondary" onClick={() => { setBriefDraft(state.project.brief); setEditingBrief(true); }}>Edit brief</button>
          ) : undefined}
        >
          <p className="small muted" style={{ marginTop: 0 }}>Every employee in this project reads the brief as shared context.</p>
          {editingBrief ? (
            <textarea aria-label="Project brief" className="textarea mono" rows={14} maxLength={20000} value={briefDraft} onChange={(e) => setBriefDraft(e.target.value)} />
          ) : (
            state.project.brief.trim() ? <Markdown source={state.project.brief} /> : <p className="muted">There is no brief yet.{canEditBrief ? " Press Edit brief to write one." : " An admin or owner can write one."}</p>
          )}
        </Modal>
      )}
    </>
  );
}

function OrgBranch({ employee, state, projectId }: { employee: Employee; state: AppState; projectId: string }) {
  const reports = reportsOf(state, employee.id);
  const subs = subagentsOf(state, employee.id);
  return (
    <div className="org-node-wrap" style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <OrgNode employee={employee} projectId={projectId} />
      {subs.length > 0 && (
        <div className="subagents" aria-label={`${employee.name}'s subagents`}>
          {subs.map((s) => (
            <Link key={s.id} href={routes.employee(projectId, s.id)} className="subagent-card" data-testid={`subagent-${s.id}`}>
              <LuGitBranch size={18} className="faint" />
              <span style={{ flex: 1 }}>
                <span className="sa-name">{s.name}</span>
                <br />
                <span className="small muted">{s.specialty}</span>
              </span>
              <span className={`dot ${s.presence === "idle" ? "idle" : ""}`} title={s.presence === "idle" ? "Idle" : "Working"} />
              <LuChevronRight className="faint" />
            </Link>
          ))}
        </div>
      )}
      {/* The top of the chart always offers a hire, even before anyone reports to them. */}
      {(reports.length > 0 || !employee.managerId) && (
        <div className="org-children">
          {reports.map((r) => (
            <div className="org-child" key={r.id}>
              <OrgBranch employee={r} state={state} projectId={projectId} />
            </div>
          ))}
          <div className="org-child">
            <div className="org-node">
              <Link href={routes.hire(projectId)} className="add-node" aria-label={`Hire a teammate reporting to ${employee.name}`}><LuPlus size={26} /></Link>
              <div className="small muted" style={{ marginTop: 10 }}>Add teammate</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OrgNode({ employee, projectId }: { employee: Employee; projectId: string }) {
  const canTalk = employee.status === "active" && employee.callable;
  return (
    <div className="org-node" data-testid={`org-node-${employee.id}`}>
      <Link href={routes.employee(projectId, employee.id)} aria-label={`Open ${employee.name}'s profile`}>
        <Avatar employee={employee} size={employee.managerId ? 92 : 112} />
      </Link>
      <div className="name">{employee.name}</div>
      <div className="title">{employee.title}</div>
      <div className="node-actions">
        {isDemo(projectId) && (
          <button className="btn btn-soft" disabled={!canTalk} onClick={() => openConversationWith(employee.id, "call")} aria-label={`Call ${employee.name}`}>
            <LuPhone /> Call
          </button>
        )}
        <button className="btn btn-ghost" disabled={!canTalk} onClick={() => openConversationWith(employee.id, "chat")} aria-label={`Chat with ${employee.name}`}>
          <LuMessageSquare />
        </button>
      </div>
      <StatusLabel employee={employee} />
    </div>
  );
}
