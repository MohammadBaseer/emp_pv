import clsx from "clsx";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LuCheck, LuChevronsRight, LuCircleCheck, LuFlag, LuInbox, LuPlay, LuSearch, LuShieldCheck, LuTrophy } from "react-icons/lu";
import { TASK_COLUMNS } from "@/lib/selectors";
import type { Task, TaskStatus } from "@/lib/types";

const ICONS: Partial<Record<TaskStatus, ReactNode>> = {
  backlog: <LuInbox />, todo: <LuPlay />, in_progress: <LuChevronsRight />, waiting_approval: <LuShieldCheck />, needs_review: <LuSearch />, done: <LuFlag />,
};

/** Where the work is now: running work first, then what waits for a person, then what has not started. */
export function activeStage(tasks: Task[]): TaskStatus | undefined {
  const busy: TaskStatus[] = ["in_progress", "waiting_approval", "needs_review", "todo", "failed", "backlog"];
  const found = busy.find((status) => tasks.some((t) => t.status === status));
  // A failed task sits in the To do column.
  return found === "failed" ? "todo" : found ?? (tasks.length ? "done" : undefined);
}

export function OverallProgress({ tasks }: { tasks: Task[] }) {
  const done = tasks.filter((t) => t.status === "done").length;
  const percent = tasks.length ? Math.round((done / tasks.length) * 100) : 0;
  return (
    <div className="overall card" data-testid="overall-progress">
      <div className="ring" style={{ background: `conic-gradient(var(--success) ${percent}%, var(--border) 0)` }}><span>{percent}%</span></div>
      <div>
        <strong>Overall progress</strong>
        <div className="small muted">{done} of {tasks.length} tasks done</div>
      </div>
    </div>
  );
}

export function StageTimeline({ counts, active }: { counts: number[]; active?: TaskStatus }) {
  const at = TASK_COLUMNS.findIndex((c) => c.status === active);
  return (
    <ol className="stages" aria-label="Workflow stages">
      {TASK_COLUMNS.map((c, i) => {
        // With everything done, the last stage is complete too.
        const phase = i < at || (i === at && c.status === "done") ? "passed" : i === at ? "active" : "upcoming";
        return (
          <li key={c.status} className={clsx("stage", phase)} aria-current={i === at ? "step" : undefined} data-testid={`stage-${c.status}`}>
            <span className="stage-node" aria-hidden>{phase === "passed" ? <LuCheck /> : ICONS[c.status]}</span>
            <span className="stage-name">{c.label}</span>
            <span className="stage-count">{counts[i]} {counts[i] === 1 ? "task" : "tasks"}</span>
          </li>
        );
      })}
    </ol>
  );
}

/** True for a few seconds after a task on this page reaches Done. */
function useJustFinished(tasks: Task[]) {
  const before = useRef(new Map<string, TaskStatus>());
  const [celebrate, setCelebrate] = useState(0);
  useEffect(() => {
    const finished = tasks.some((t) => t.status === "done" && before.current.has(t.id) && before.current.get(t.id) !== "done");
    before.current = new Map(tasks.map((t) => [t.id, t.status]));
    if (finished) setCelebrate((n) => n + 1);
  }, [tasks]);
  useEffect(() => {
    if (!celebrate) return;
    const timer = setTimeout(() => setCelebrate(0), 2500);
    return () => clearTimeout(timer);
  }, [celebrate]);
  return celebrate;
}

export function Celebration({ tasks }: { tasks: Task[] }) {
  const done = tasks.filter((t) => t.status === "done").length;
  const celebrate = useJustFinished(tasks);
  if (!done) return null;
  return (
    <div className={clsx("celebration", celebrate > 0 && "burst")} data-testid="celebration">
      {celebrate > 0 && <span key={celebrate} className="confetti" aria-hidden>{Array.from({ length: 14 }, (_, i) => <i key={i} style={{ left: `${5 + i * 6.6}%`, animationDelay: `${(i % 5) * 0.09}s` }} />)}</span>}
      <LuTrophy aria-hidden />
      <strong>{done === tasks.length ? "Everything is done!" : "Great work!"}</strong>
      <span className="small muted">{done} {done === 1 ? "task" : "tasks"} completed</span>
    </div>
  );
}

/** Only real numbers: finished subtasks. A running task has no known percentage, so its bar just moves. */
export function CardProgress({ task, subtasks, running }: { task: Task; subtasks: Task[]; running: boolean }) {
  if (task.status === "done") return <span className="card-done"><LuCircleCheck aria-hidden /> Completed</span>;
  if (subtasks.length) {
    const done = subtasks.filter((s) => s.status === "done").length;
    return (
      <span className="card-progress">
        <span className="bar" role="progressbar" aria-label="Subtasks done" aria-valuemin={0} aria-valuemax={subtasks.length} aria-valuenow={done}><i style={{ width: `${(done / subtasks.length) * 100}%` }} /></span>
        {done} of {subtasks.length}
      </span>
    );
  }
  if (!running) return null;
  return <span className="card-progress"><span className="bar moving" role="progressbar" aria-label="Work in progress"><i /></span></span>;
}
