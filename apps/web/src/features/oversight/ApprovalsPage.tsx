"use client";

import Link from "next/link";
import { useState } from "react";
import { LuCheck, LuShieldCheck, LuX } from "react-icons/lu";
import { AppTile, Avatar, EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import type { Approval } from "@/lib/types";
import { decideApproval, isDemo, proposedSubtasks } from "@/lib/workspace";

export function ApprovalsPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const pending = state.approvals.filter((a) => a.status === "pending");
  const decided = state.approvals.filter((a) => a.status !== "pending").slice(0, 10);
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Approvals`} title="Approvals" subtitle="Your employees ask before risky actions. Review what they want to do, edit it if needed, then decide." />
      {pending.length === 0 ? (
        <div className="card"><EmptyState icon={<LuShieldCheck />} title="Nothing to approve" body={isDemo(state.project.id) ? "When an employee wants to write to one of your apps, the request appears here." : "When an employee asks to add subtasks or create a GitHub issue, the request appears here."} /></div>
      ) : (
        <div className="stack">{pending.map((a) => <ApprovalCard key={a.id} a={a} projectId={projectId} />)}</div>
      )}
      {decided.length > 0 && (
        <>
          <h2 className="overline" style={{ margin: "32px 0 12px" }}>Recently decided</h2>
          <div className="card">
            {decided.map((a) => (
              <div key={a.id} className="list-row">
                <span style={{ flex: 1 }}>{a.summary}{a.resultUrl && <> · <a className="link-btn" href={a.resultUrl} target="_blank" rel="noreferrer">Open on GitHub</a></>}</span>
                <span className={`badge ${a.status === "approved" ? "success" : "danger"}`}>{a.status}</span>
                <span className="small faint"><TimeAgo at={a.decidedAt} /></span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

function ApprovalCard({ a, projectId }: { a: Approval; projectId: string }) {
  const state = useAppState();
  const e = byId(state, a.employeeId);
  const task = state.tasks.find((t) => t.id === a.taskId);
  const integ = state.integrations.find((i) => i.id === a.integrationId);
  const [payload, setPayload] = useState(a.payload);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(a.issue?.title ?? "");
  const subtasks = !isDemo(state.project.id) && !a.issue;
  const edited = payload !== a.payload || (!!a.issue && title !== a.issue.title);
  const empty = a.issue ? !title.trim() : !payload.trim();
  // The demo has no roles: everything can be decided there.
  const mayDecide = a.canDecide !== false;
  const details = subtasks ? proposedSubtasks(a.id).filter((s) => s.description) : [];
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    try {
      await decideApproval(a.id, decision, decision === "approve" && edited ? (a.issue ? { title, body: payload } : payload) : undefined);
      toast(decision === "reject" ? "Request rejected" : edited ? "Edited and approved" : "Approved");
    } catch (error) {
      toast((error as Error).message, "error");
    }
    setBusy(false);
  };
  return (
    <article className="card card-pad" data-testid="approval-card">
      <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        {e && <Avatar employee={e} size={38} />}
        <div style={{ flex: 1 }}>
          <strong style={{ color: "var(--text-strong)" }}>{a.summary}</strong>
          <div className="small muted">
            {task && <Link className="link-btn" href={`${routes.kanban(projectId)}?task=${task.id}`}>{taskKey(state, task)} {task.title}</Link>} · waiting <TimeAgo at={a.createdAt} />
          </div>
        </div>
        {integ && <span className="row small muted"><AppTile integration={integ} size="sm" /> {integ.name} · {a.toolName}</span>}
      </div>
      {a.issue && (
        <div className="field" style={{ marginBottom: 10 }}>
          <label htmlFor={`title-${a.id}`}>Issue title for {a.issue.repo}</label>
          <input id={`title-${a.id}`} className="input" value={title} readOnly={!mayDecide} onChange={(ev) => setTitle(ev.target.value)} />
        </div>
      )}
      <div className="field">
        <label htmlFor={`payload-${a.id}`}>{subtasks ? "Subtasks to add, one per line (you can edit them)" : a.issue ? "Issue text (everyone who can see the repository will see it)" : "Content to send (you can edit it)"}</label>
        <textarea id={`payload-${a.id}`} className="textarea mono" value={payload} readOnly={!mayDecide} onChange={(ev) => setPayload(ev.target.value)} />
      </div>
      {details.length > 0 && (
        <ul className="small muted">{details.map((s, i) => <li key={i}><strong>{s.title}</strong>: {s.description}</li>)}</ul>
      )}
      {a.issue && (
        <p className="small muted">{mayDecide ? "This will be created by the Crew app on GitHub." : "Only an admin or owner can decide this."}</p>
      )}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
        <button className="btn btn-ghost" disabled={busy || !mayDecide} onClick={() => decide("reject")}><LuX /> Reject</button>
        <button className="btn btn-primary" disabled={busy || empty || !mayDecide} onClick={() => decide("approve")}>
          <LuCheck /> {edited ? "Approve edited" : "Approve"}
        </button>
      </div>
    </article>
  );
}
