"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  LuBriefcase, LuChevronDown, LuCircleAlert, LuCircleCheck, LuGitBranch, LuListChecks, LuPlay, LuPlus, LuSearch, LuShieldCheck, LuSquare, LuTrash2, LuWrench, LuX,
} from "react-icons/lu";
import { Avatar, ConfirmDialog, Modal, PageHeader, TimeAgo, toast, useEscape, Waveform } from "@/components/ui";
import { formatDate, formatDateTime, money } from "@/lib/format";
import { routes } from "@/lib/routes";
import { activeRun, byId, STATUS_LABEL, TASK_COLUMNS, taskKey } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";
import { agent, board, isDemo } from "@/lib/workspace";
import { parseLabels, type Sprint } from "@/lib/task-extras";
import { Attachments, SprintsDialog, useSprints } from "./TaskExtras";
import { activeStage, CardProgress, Celebration, OverallProgress, STAGE_ICONS, StageTimeline } from "./BoardProgress";
import type { AppState, Priority, RunStep, Task, TaskStatus } from "@/lib/types";

/** Cards a column shows before the rest are folded away. */
const SHOWN = 3;
const PRIORITIES: Priority[] = ["none", "low", "medium", "high", "urgent"];
/** Only agent runs set these, so people cannot choose them in a real workspace. */
const RUN_STATUSES: TaskStatus[] = ["waiting_approval", "failed"];

/** Runs a change and shows why if it fails; returns false then. */
async function attempt(change: Promise<unknown>, done?: string) {
  try {
    await change;
    if (done) toast(done);
    return true;
  } catch (error) {
    toast((error as Error).message, "error");
    return false;
  }
}

export function KanbanPage({ projectId, initialTaskId }: { projectId: string; initialTaskId?: string }) {
  const state = useAppState();
  const demo = isDemo(state.project.id);
  const router = useRouter();
  const [openId, setOpenId] = useState<string | undefined>(initialTaskId);
  const [creating, setCreating] = useState<TaskStatus | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const [q, setQ] = useState("");
  const [assignee, setAssignee] = useState("");
  const [label, setLabel] = useState("");
  const [sprint, setSprint] = useState("");
  const [managing, setManaging] = useState(false);
  const { sprints, reload: reloadSprints } = useSprints(!demo, projectId);
  const labels = [...new Set(state.tasks.flatMap((t) => t.labels ?? []))].sort();
  const today = new Date().toISOString().slice(0, 10);
  const running = sprints.find((s) => s.startDay <= today && today <= s.endDay);
  const [expanded, setExpanded] = useState<TaskStatus[]>([]);
  // A card someone just added or dropped must not disappear into the folded part.
  const unfold = (status: TaskStatus) => setExpanded((all) => (all.includes(status) ? all : [...all, status]));

  const open = (id?: string) => {
    setOpenId(id);
    router.replace(id ? `${routes.kanban(projectId)}?task=${id}` : routes.kanban(projectId));
  };
  const visible = useMemo(
    () => state.tasks.filter((t) => (!q || t.title.toLowerCase().includes(q.toLowerCase())) && (!assignee || (assignee === "none" ? !t.assigneeId : t.assigneeId === assignee))
      && (!label || !!t.labels?.includes(label)) && (!sprint || (sprint === "none" ? !t.sprintId : t.sprintId === sprint))),
    [state.tasks, q, assignee, label, sprint],
  );
  const columns = TASK_COLUMNS.map((c) => ({
    ...c,
    tasks: visible.filter((t) => t.status === c.status || (c.status === "todo" && t.status === "failed")).sort((a, b) => a.order - b.order),
  }));
  const assignees = state.employees.filter((e) => e.status !== "fired");
  const openTask = state.tasks.find((t) => t.id === openId);
  // From all tasks: searching or filtering does not change how far the project is.
  const active = activeStage(state.tasks);

  const drop = (status: TaskStatus) => {
    if (dragId) {
      const t = state.tasks.find((x) => x.id === dragId);
      if (!demo && RUN_STATUSES.includes(status)) toast("Only an agent run can put a task there", "error");
      else {
        attempt(board.move(dragId, status));
        if (t?.status !== status) unfold(status);
      }
      if (demo && t && status === "in_progress" && !t.assigneeId) toast("Assign the task so an employee can work on it", "error");
    }
    setDragId(null);
    setOver(null);
  };

  return (
    <>
      <PageHeader
        crumb={demo ? `${state.project.name} / Sprint ${String(state.project.sprint).padStart(2, "0")}` : `${state.project.name} / ${running?.name ?? "Kanban"}`}
        title="Kanban"
        subtitle={demo ? "Drag a card to In progress and its AI assignee starts working on it." : "Open a task to have its AI employee work on it."}
        actions={
          <div className="row">
            {!demo && <button className="btn btn-secondary" onClick={() => setManaging(true)}>Sprints</button>}
            <button className="btn btn-primary" onClick={() => setCreating("todo")}><LuPlus /> New task</button>
          </div>
        }
      />
      <div className="row" style={{ marginBottom: 16, flexWrap: "wrap" }}>
        <OverallProgress tasks={state.tasks} />
        <span className="spacer" />
        <div className="search" style={{ width: 260 }}><LuSearch /><input className="input" aria-label="Search tasks" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <select className="select" aria-label="Filter by assignee" style={{ width: 220 }} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
          <option value="">All assignees</option>
          <option value="none">Unassigned</option>
          {assignees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>
        {sprints.length > 0 && (
          <select className="select" aria-label="Filter by sprint" style={{ width: 180 }} value={sprint} onChange={(e) => setSprint(e.target.value)}>
            <option value="">All sprints</option>
            <option value="none">Not in a sprint</option>
            {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        {labels.length > 0 && (
          <select className="select" aria-label="Filter by label" style={{ width: 160 }} value={label} onChange={(e) => setLabel(e.target.value)}>
            <option value="">All labels</option>
            {labels.map((l) => <option key={l} value={l}>{l}</option>)}
          </select>
        )}
      </div>
      <div className="board-scroll">
      <StageTimeline counts={columns.map((c) => c.tasks.length)} active={active} />
      <div className="board" data-testid="board">
        {columns.map((col) => (
          <section
            key={col.status}
            className={clsx("column", active === col.status && "active", col.status === "done" && "finished", over === col.status && "drop")}
            aria-label={col.label}
            data-testid={`column-${col.status}`}
            onDragOver={(e) => { e.preventDefault(); setOver(col.status); }}
            onDragLeave={() => setOver((o) => (o === col.status ? null : o))}
            onDrop={(e) => { e.preventDefault(); drop(col.status); }}
          >
            <div className="column-head">
              <span className="column-icon" aria-hidden>{STAGE_ICONS[col.status]}</span>
              {col.label}<span className="badge">{col.tasks.length}</span>
              {(demo || !RUN_STATUSES.includes(col.status)) && <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto", padding: 4 }} aria-label={`Add task to ${col.label}`} onClick={() => setCreating(col.status)}><LuPlus /></button>}
            </div>
            {col.tasks.slice(0, expanded.includes(col.status) ? undefined : SHOWN).map((t) => <TaskCard key={t.id} t={t} state={state} onOpen={() => open(t.id)} onDragStart={() => setDragId(t.id)} />)}
            {col.tasks.length > SHOWN && (
              <button className="more-tasks" aria-expanded={expanded.includes(col.status)} onClick={() => setExpanded((all) => (all.includes(col.status) ? all.filter((s) => s !== col.status) : [...all, col.status]))}>
                {expanded.includes(col.status) ? "Show less" : <><span className="badge primary">+{col.tasks.length - SHOWN}</span> more {col.tasks.length - SHOWN === 1 ? "task" : "tasks"}</>}
                <LuChevronDown aria-hidden />
              </button>
            )}
            {col.tasks.length === 0 && <p className="small faint" style={{ textAlign: "center", padding: "24px 0" }}>Drop tasks here</p>}
            {col.status === "done" && <Celebration tasks={state.tasks} />}
          </section>
        ))}
      </div>
      </div>
      {managing && <SprintsDialog sprints={sprints} onChange={reloadSprints} onClose={() => setManaging(false)} />}
      {creating && <NewTaskDialog state={state} sprints={sprints} initialStatus={creating} onCreated={unfold} onClose={() => setCreating(null)} />}
      {openTask && <TaskDrawer key={openTask.id} sprints={sprints} task={openTask} state={state} projectId={projectId} onClose={() => open(undefined)} />}
    </>
  );
}

function TaskCard({ t, state, onOpen, onDragStart }: { t: Task; state: AppState; onOpen: () => void; onDragStart: () => void }) {
  const e = byId(state, t.assigneeId);
  const working = activeRun(t)?.status === "running";
  return (
    <button className={clsx("task-card", t.status === "failed" && "failed", working && "running")} draggable onDragStart={(ev) => { ev.dataTransfer.setData("text/plain", t.id); onDragStart(); }} onClick={onOpen} data-testid={`task-${t.number}`}>
      <div className="task-meta">
        <span>{taskKey(state, t)}</span>
        {t.priority !== "none" && <span className={clsx("prio", t.priority)}>{t.priority}</span>}
        {t.status === "failed" && <span className="badge danger">Failed</span>}
        {t.status === "waiting_approval" && <LuShieldCheck color="var(--warning)" aria-label="Waiting for approval" />}
      </div>
      <div className="t-title">{t.title}</div>
      {!!t.labels?.length && <div className="task-labels">{t.labels.map((l) => <span key={l} className="badge">{l}</span>)}</div>}
      <div className="task-who">
        {e ? <span className="task-assignee"><Avatar employee={e} size={22} /><span>{e.name}</span></span> : <span className="faint small">Unassigned</span>}
      </div>
      {working ? (
        <div className="task-state" data-testid="working">
          <span className="task-working"><LuBriefcase aria-hidden /><span>Working</span></span>
          <i className="task-divider" aria-hidden />
          <Waveform seed={t.id} mode="live" count={10} />
        </div>
      ) : t.dueAt ? <div className="task-state"><span suppressHydrationWarning>Due {formatDate(t.dueAt)}</span></div> : null}
      <CardProgress task={t} subtasks={state.tasks.filter((s) => s.parentId === t.id)} />
      {working && <span className="task-wave" aria-hidden />}
    </button>
  );
}

function NewTaskDialog({ state, sprints, initialStatus, onCreated, onClose }: { state: AppState; sprints: Sprint[]; initialStatus: TaskStatus; onCreated: (status: TaskStatus) => void; onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [assigneeId, setAssigneeId] = useState("");
  const [priority, setPriority] = useState<Priority>("medium");
  const [due, setDue] = useState("");
  const [startNow, setStartNow] = useState(false);
  const [labelText, setLabelText] = useState("");
  const [sprintId, setSprintId] = useState("");
  const [touched, setTouched] = useState(false);
  const active = state.employees.filter((e) => e.status === "active");
  const demo = isDemo(state.project.id);
  const [saving, setSaving] = useState(false);
  const submit = async () => {
    setTouched(true);
    if (!title.trim() || saving) return;
    setSaving(true);
    let id = "";
    const created = await attempt(board.create({ title, description, assigneeId: assigneeId || undefined, priority, status: initialStatus, dueAt: due ? new Date(`${due}T17:00:00`).getTime() : undefined, labels: parseLabels(labelText), sprintId: sprintId || undefined }).then((value) => { id = value; }));
    setSaving(false);
    if (!created) return;
    if (startNow && assigneeId) {
      const r = actions.startRun(id);
      if (r.error) toast(r.error, "error");
    }
    onCreated(initialStatus);
    toast("Task created");
    onClose();
  };
  return (
    <Modal title="New task" onClose={onClose} footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={saving} onClick={submit}>Create task</button></>}>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="field">
          <label htmlFor="task-title">Title</label>
          <input id="task-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
          {touched && !title.trim() && <span className="error-text">A title is required.</span>}
        </div>
        <div className="field"><label htmlFor="task-desc">Description</label><textarea id="task-desc" className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What does done look like?" /></div>
        <div className="grid grid-3">
          <div className="field"><label htmlFor="task-assignee">Assignee</label>
            <select id="task-assignee" className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Unassigned</option>
              {active.map((e) => <option key={e.id} value={e.id}>{e.name}{e.kind === "subagent" ? ` (${e.specialty})` : ""}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="task-priority">Priority</label>
            <select id="task-priority" className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          </div>
          <div className="field"><label htmlFor="task-due">Due date</label><input id="task-due" type="date" className="input" value={due} onChange={(e) => setDue(e.target.value)} /></div>
        </div>
        {!demo && (
          <div className="row" style={{ flexWrap: "wrap" }}>
            <div className="field" style={{ flex: 1 }}><label htmlFor="task-labels">Labels</label><input id="task-labels" className="input" placeholder="bug, urgent" value={labelText} onChange={(e) => setLabelText(e.target.value)} /></div>
            {sprints.length > 0 && (
              <div className="field" style={{ flex: 1 }}><label htmlFor="task-sprint">Sprint</label>
                <select id="task-sprint" className="select" value={sprintId} onChange={(e) => setSprintId(e.target.value)}>
                  <option value="">None</option>
                  {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
            )}
          </div>
        )}
        {demo && <label className="row small"><input type="checkbox" checked={startNow} disabled={!assigneeId} onChange={(e) => setStartNow(e.target.checked)} /> Start work right away</label>}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const STEP_ICON: Record<RunStep["type"], ReactNode> = {
  plan: <LuListChecks />, tool_call: <LuWrench />, approval: <LuShieldCheck />, delegate: <LuGitBranch />, result: <LuCircleCheck />, error: <LuCircleAlert />,
};

function TaskDrawer({ task, state, projectId, sprints, onClose }: { sprints: Sprint[]; task: Task; state: AppState; projectId: string; onClose: () => void }) {
  const [comment, setComment] = useState("");
  const [changes, setChanges] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [title, setTitle] = useState(task.title);
  const [desc, setDesc] = useState(task.description);
  const [labelText, setLabelText] = useState((task.labels ?? []).join(", "));
  const e = byId(state, task.assigneeId);
  const run = activeRun(task);
  const approval = state.approvals.find((a) => a.taskId === task.id && a.status === "pending");
  const assignees = state.employees.filter((x) => x.status === "active" || x.id === task.assigneeId);
  const start = () => {
    if (!isDemo(state.project.id)) return void attempt(agent.start(task.id));
    const r = actions.startRun(task.id);
    if (r.error) toast(r.error, "error");
  };
  const runs = [...task.runs].reverse();
  const parent = state.tasks.find((t) => t.id === task.parentId);
  const subtasks = state.tasks.filter((t) => t.parentId === task.id);
  const demo = isDemo(state.project.id);
  useEscape(onClose);
  useEffect(() => {
    attempt(board.loadComments(task.id));
    attempt(agent.loadRuns(task.id));
  }, [task.id]);
  const running = run?.status === "running";
  useEffect(() => {
    if (!running || demo) return;
    const timer = setInterval(() => agent.loadRuns(task.id).catch(() => {}), 1500);
    return () => clearInterval(timer);
  }, [running, demo, task.id]);

  return (
    <div className="overlay" onMouseDown={(ev) => ev.target === ev.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-modal="true" aria-label={`Task ${taskKey(state, task)}`}>
        <div className="row" style={{ marginBottom: 12 }}>
          <span className="overline">{taskKey(state, task)} · {STATUS_LABEL[task.status]}</span>
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} aria-label="Close task" onClick={onClose}><LuX /></button>
        </div>
        <input aria-label="Task title" className="input" style={{ fontSize: 22, fontWeight: 700, border: "1px solid transparent", padding: "6px 8px", marginLeft: -8 }} value={title} onChange={(ev) => setTitle(ev.target.value)} onBlur={() => title.trim() && title !== task.title && attempt(board.update(task.id, { title: title.trim() }))} />

        <div className="grid grid-3" style={{ margin: "16px 0" }}>
          <div className="field"><label htmlFor="d-status">Status</label>
            <select id="d-status" className="select" value={task.status} onChange={(ev) => attempt(board.move(task.id, ev.target.value as TaskStatus))}>
              {(Object.keys(STATUS_LABEL) as TaskStatus[]).filter((s) => demo || s === task.status || !RUN_STATUSES.includes(s)).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="d-assignee">Assignee</label>
            <select id="d-assignee" className="select" value={task.assigneeId ?? ""} disabled={!!run} onChange={(ev) => attempt(board.update(task.id, { assigneeId: ev.target.value || undefined }))}>
              <option value="">Unassigned</option>
              {assignees.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
          <div className="field"><label htmlFor="d-priority">Priority</label>
            <select id="d-priority" className="select" value={task.priority} onChange={(ev) => attempt(board.update(task.id, { priority: ev.target.value as Priority }))}>{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</select>
          </div>
        </div>

        <div className="card card-pad" style={{ background: "var(--primary-50)", boxShadow: "none", marginBottom: 18 }}>
          <div className="row" style={{ flexWrap: "wrap" }}>
            {e ? <><Avatar employee={e} size={30} /><strong>{e.name}</strong></> : <span className="muted">Assign an AI employee to run this task.</span>}
            <span className="spacer" />
            {run?.status === "running" && <><Waveform seed={task.id} mode="live" count={12} /><button className="btn btn-secondary btn-sm" onClick={() => demo ? actions.cancelRun(task.id) : void attempt(agent.cancel(task.id, run.id), "Run cancelled")}><LuSquare /> Cancel run</button></>}
            {approval && <Link className="btn btn-primary btn-sm" href={routes.approvals(projectId)}><LuShieldCheck /> Review approval</Link>}
            {!run && !approval && task.status !== "done" && task.status !== "needs_review" && (
              <button className="btn btn-primary btn-sm" disabled={!e} onClick={start}><LuPlay /> {task.runs.length ? "Retry" : "Start work"}</button>
            )}
          </div>
          {task.status === "needs_review" && (
            <div className="stack" style={{ marginTop: 14 }}>
              <textarea aria-label="Feedback for changes" className="textarea" style={{ minHeight: 60 }} placeholder="Optional: what should change?" value={changes} onChange={(ev) => setChanges(ev.target.value)} />
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button className="btn btn-secondary btn-sm" onClick={async () => {
                  if (demo) { actions.reviewTask(task.id, "changes", changes); toast("Sent back with your feedback"); }
                  else if (!(await attempt(agent.review(task.id, "changes", changes), "Sent back with your feedback"))) return;
                  setChanges("");
                }}>Request changes</button>
                <button className="btn btn-primary btn-sm" onClick={() => {
                  if (demo) { actions.reviewTask(task.id, "accept"); toast("Task accepted"); }
                  else attempt(agent.review(task.id, "accept", changes), "Task accepted");
                }}><LuCircleCheck /> Accept</button>
              </div>
            </div>
          )}
        </div>

        <div className="field" style={{ marginBottom: 22 }}>
          <label htmlFor="d-desc">Description</label>
          <textarea id="d-desc" className="textarea" value={desc} onChange={(ev) => setDesc(ev.target.value)} onBlur={() => desc !== task.description && attempt(board.update(task.id, { description: desc }))} />
        </div>

        {!demo && (
          <>
            <div className="row" style={{ marginBottom: 22, flexWrap: "wrap" }}>
              <div className="field" style={{ flex: 1 }}><label htmlFor="d-labels">Labels</label>
                <input id="d-labels" className="input" placeholder="bug, urgent" value={labelText} onChange={(ev) => setLabelText(ev.target.value)}
                  onBlur={() => { const next = parseLabels(labelText); if (next.join() !== (task.labels ?? []).join()) attempt(board.update(task.id, { labels: next }), "Labels saved"); }} />
              </div>
              {sprints.length > 0 && (
                <div className="field" style={{ flex: 1 }}><label htmlFor="d-sprint">Sprint</label>
                  <select id="d-sprint" className="select" value={task.sprintId ?? ""} onChange={(ev) => attempt(board.update(task.id, { sprintId: ev.target.value || undefined }))}>
                    <option value="">None</option>
                    {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>
              )}
            </div>
            <Attachments taskId={task.id} />
          </>
        )}

        {parent && <p className="small muted">Subtask of {taskKey(state, parent)} {parent.title}</p>}
        {subtasks.length > 0 && (
          <div style={{ marginBottom: 22 }} data-testid="subtasks">
            <h3 style={{ margin: "0 0 10px", fontSize: 17 }}>Subtasks</h3>
            {subtasks.map((s) => (
              <div key={s.id} className="list-row" style={{ padding: "8px 0" }}>
                <span style={{ flex: 1 }}>{taskKey(state, s)} {s.title}</span>
                <span className="badge">{STATUS_LABEL[s.status]}</span>
              </div>
            ))}
          </div>
        )}

        <h3 style={{ margin: "0 0 10px", fontSize: 17 }}>Runs</h3>
        {runs.length === 0 && <p className="small muted">No runs yet.</p>}
        {runs.map((r, i) => (
          <div key={r.id} className="card card-pad" style={{ marginBottom: 12 }} data-testid="run">
            <div className="row small muted" style={{ marginBottom: 6 }}>
              <strong style={{ color: "var(--text-strong)" }}>Attempt {runs.length - i}</strong>
              <span className={clsx("badge", r.status === "succeeded" && "success", r.status === "failed" && "danger", r.status === "waiting_approval" && "warning", r.status === "running" && "primary")}>{r.status.replace("_", " ")}</span>
              <span className="spacer" />
              <span suppressHydrationWarning>{formatDateTime(r.startedAt)}</span>
              {r.costCents > 0 && <span>{money(r.costCents)}</span>}
            </div>
            {!demo && r.status === "succeeded" && <p className="small faint" style={{ margin: "0 0 8px" }}>Written by AI. Nothing outside Uswah was changed. Check it before you accept.</p>}
            <ul className="steps">
              {r.steps.map((s) => (
                <li key={s.id}>
                  <span className={clsx("step-icon", s.type)}>{STEP_ICON[s.type]}</span>
                  <div><div style={{ fontWeight: 500 }}>{s.label}</div>{s.detail && <div className="small muted mono" style={{ whiteSpace: "pre-wrap" }}>{s.detail}</div>}</div>
                </li>
              ))}
            </ul>
          </div>
        ))}

        <h3 style={{ margin: "22px 0 10px", fontSize: 17 }}>Comments</h3>
        {task.comments.map((c) => (
          <div key={c.id} className="list-row" style={{ padding: "10px 0" }}>
            <strong>{c.author === "user" ? c.authorName ?? state.user.name : byId(state, c.author)?.name}</strong>
            <span style={{ flex: 1 }}>{c.body}</span>
            <span className="small faint"><TimeAgo at={c.at} /></span>
          </div>
        ))}
        <form className="row" style={{ marginTop: 10 }} onSubmit={async (ev) => { ev.preventDefault(); if (comment.trim() && await attempt(board.comment(task.id, comment.trim()))) setComment(""); }}>
          <input className="input" aria-label="Add a comment" placeholder="Add a comment" value={comment} onChange={(ev) => setComment(ev.target.value)} />
          <button className="btn btn-secondary" type="submit" disabled={!comment.trim()}>Comment</button>
        </form>

        <div className="row" style={{ marginTop: 32 }}>
          <span className="small faint" suppressHydrationWarning>Created {formatDateTime(task.createdAt)}{demo && ` · source: ${task.source}`}</span>
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto", color: "var(--danger)" }} onClick={() => setConfirmDelete(true)}><LuTrash2 /> Delete</button>
        </div>
        {confirmDelete && (
          <ConfirmDialog title="Delete this task?" body={subtasks.length ? `The task, its comments and its ${subtasks.length} subtask(s) are removed. This can't be undone.` : "The task and its comments are removed. This can't be undone."} confirmLabel="Delete task" danger onCancel={() => setConfirmDelete(false)}
            onConfirm={async () => { if (await attempt(board.remove(task.id), "Task deleted")) onClose(); }} />
        )}
      </aside>
    </div>
  );
}
