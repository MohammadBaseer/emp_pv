import { parseIntent, pickResponder } from "../agent-sim";
import { createSeed, INTEGRATIONS, jdMarkdown } from "../seed";
import type {
  AppState, ApprovalRule, Autonomy, Employee, ID, MemoryType, Priority, Run, RunStep, Task, TaskStatus,
} from "../types";
import type { Store } from "./core";

export interface Deps {
  now(): number;
  schedule(fn: () => void, ms: number): void;
  id(prefix: string): string;
}

export const defaultDeps: Deps = {
  now: () => Date.now(),
  schedule: (fn, ms) => void setTimeout(fn, ms),
  id: (prefix) => `${prefix}-${Math.random().toString(36).slice(2, 10)}`,
};

/** Step timing of the simulated agent (ms). Exported so tests can reason about it. */
export const STEP_MS = 650;

export const OPEN_STATUSES: TaskStatus[] = ["backlog", "todo", "in_progress", "waiting_approval", "needs_review", "failed"];

export interface HireInput {
  name: string;
  title: string;
  mission: string;
  responsibilities: string[];
  managerId?: ID;
  tools: string[];
  autonomy: Autonomy;
  monthlyBudgetCents: number;
  callable: boolean;
}

export interface TaskInput {
  title: string;
  description?: string;
  assigneeId?: ID;
  priority?: Priority;
  status?: TaskStatus;
  dueAt?: number;
  source?: Task["source"];
  labels?: string[];
  sprintId?: ID;
}

export type Actions = ReturnType<typeof createActions>;

export function createActions(store: Store<AppState>, deps: Deps = defaultDeps) {
  const { now, schedule, id } = deps;
  const S = () => store.get();
  const emp = (s: AppState, eid: ID) => s.employees.find((e) => e.id === eid);
  const taskKey = (n: number) => `${S().project.key}-${n}`;

  function notify(s: AppState, text: string) {
    s.notifications.unshift({ id: id("ntf"), text, at: now(), read: false });
  }
  function memory(s: AppState, employeeId: ID, content: string, type: MemoryType, source: "system" | "task" | "conversation" | "manual") {
    s.memories.unshift({ id: id("mem"), employeeId, content, type, pinned: false, source, createdAt: now() });
  }
  function step(run: Run, type: RunStep["type"], label: string, detail?: string) {
    run.steps.push({ id: id("step"), type, label, detail, at: now() });
  }
  function findRun(s: AppState, taskId: ID, runId: ID) {
    const task = s.tasks.find((t) => t.id === taskId);
    const run = task?.runs.find((r) => r.id === runId);
    return { task, run };
  }
  function setPresence(s: AppState, eid: ID | undefined, presence: Employee["presence"]) {
    const e = eid ? emp(s, eid) : undefined;
    if (e && e.status === "active") {
      const isManager = s.employees.some((x) => x.managerId === e.id && x.status === "active");
      e.presence = isManager && presence === "idle" ? "coordinating" : presence;
      e.lastWorkedAt = now();
    }
  }
  function enabledGrants(s: AppState, eid: ID) {
    return s.grants.filter((g) => g.employeeId === eid && g.enabled && s.integrations.find((i) => i.id === g.integrationId)?.status === "connected");
  }
  function needsApproval(rule: ApprovalRule, effect: "read" | "write" | "destructive", autonomy: Autonomy) {
    if (effect === "read") return false;
    if (effect === "destructive" || rule === "always") return true;
    if (rule === "never") return false;
    return autonomy !== "act_and_report";
  }

  // ---------- agent run simulation ----------
  function scheduleRun(taskId: ID, runId: ID) {
    const alive = () => {
      const { task, run } = findRun(S(), taskId, runId);
      return task && run && run.status === "running" && !S().killSwitch ? { task, run } : undefined;
    };
    schedule(() => {
      if (!alive()) return;
      store.mutate((s) => {
        const { run } = findRun(s, taskId, runId);
        if (run) step(run, "plan", "Planned 3 steps", "1. Gather context  2. Do the work  3. Report the result");
      });
      schedule(() => {
        if (!alive()) return;
        store.mutate((s) => {
          const { task, run } = findRun(s, taskId, runId);
          if (!task || !run) return;
          const g = enabledGrants(s, task.assigneeId!)[0];
          const integ = g && s.integrations.find((i) => i.id === g.integrationId);
          step(run, "tool_call", integ ? `Read context from ${integ.name}` : "Reviewed the task description", integ ? `${integ.id}.${integ.tools.find((t) => t.effect === "read")?.name}` : undefined);
        });
        schedule(() => {
          if (!alive()) return;
          let paused = false;
          store.mutate((s) => {
            const { task, run } = findRun(s, taskId, runId);
            if (!task || !run) return;
            const e = emp(s, task.assigneeId!)!;
            const writeGrant = enabledGrants(s, e.id).find((g) => s.integrations.find((i) => i.id === g.integrationId)?.tools.some((t) => t.effect === "write"));
            if (!writeGrant) return;
            const integ = s.integrations.find((i) => i.id === writeGrant.integrationId)!;
            const tool = integ.tools.find((t) => t.effect === "write")!;
            if (needsApproval(writeGrant.approval, tool.effect, e.autonomy)) {
              paused = true;
              run.status = "waiting_approval";
              task.status = "waiting_approval";
              const summary = `${e.name} wants to call ${integ.name} → ${tool.name}`;
              step(run, "approval", "Waiting for approval", summary);
              s.approvals.unshift({
                id: id("apr"), taskId, runId, employeeId: e.id, integrationId: integ.id, toolName: tool.name,
                summary, payload: `Update for ${taskKey(task.number)} "${task.title}":\nWork is ready. Summary and links are attached to the task.`,
                status: "pending", createdAt: now(),
              });
              setPresence(s, e.id, "waiting");
              notify(s, `${e.name} needs your approval on ${taskKey(task.number)}`);
            } else {
              executeWrite(s, task, run, e, integ.id, tool.name);
            }
          });
          if (!paused) scheduleFinish(taskId, runId);
        }, STEP_MS);
      }, STEP_MS);
    }, STEP_MS);
  }

  function executeWrite(s: AppState, task: Task, run: Run, e: Employee, integrationId: ID, toolName: string, approved = false) {
    const integ = s.integrations.find((i) => i.id === integrationId)!;
    step(run, "tool_call", `${approved ? "Approved — called" : "Called"} ${integ.name} → ${toolName}`, `${integ.id}.${toolName}`);
    s.activities.unshift({ id: id("act"), employeeId: e.id, integrationId, summary: `${integ.name}: ${toolName.replace(/_/g, " ")} for ${taskKey(task.number)}`, at: now(), rollback: "available" });
  }

  function scheduleFinish(taskId: ID, runId: ID) {
    schedule(() => {
      store.mutate((s) => {
        const { task, run } = findRun(s, taskId, runId);
        if (!task || !run || run.status !== "running" || s.killSwitch) return;
        const e = emp(s, task.assigneeId!);
        run.status = "succeeded";
        run.finishedAt = now();
        run.costCents = 18 + run.steps.length * 7;
        step(run, "result", "Delivered result for review", `Summary posted on ${taskKey(task.number)}.`);
        task.status = "needs_review";
        if (e) {
          e.spentCents += run.costCents;
          setPresence(s, e.id, "idle");
          notify(s, `${e.name} finished ${taskKey(task.number)} — ready for review`);
        }
      });
    }, STEP_MS);
  }

  function failRun(s: AppState, task: Task, run: Run, reason: string) {
    run.status = "failed";
    run.finishedAt = now();
    step(run, "error", reason);
    task.status = "failed";
    setPresence(s, task.assigneeId, "idle");
  }

  // ---------- public actions ----------
  const actions = {
    // employees
    hireEmployee(input: HireInput): ID {
      const eid = id("emp");
      const jdId = id("jd");
      store.mutate((s) => {
        const t = now();
        s.jobDescriptions.push({ id: jdId, title: input.title, versions: [{ version: 1, content: jdMarkdown(input.title, input.mission, input.responsibilities), status: "approved", createdAt: t, approvedAt: t, approvedBy: s.user.name }] });
        const colors = ["#7C5CFA", "#E0739B", "#3BA4A0", "#E8A33D", "#5B8DEF", "#9B6BDF"];
        s.employees.push({
          id: eid, name: input.name, title: input.title, kind: "teammate", managerId: input.managerId,
          status: "active", presence: "idle", callable: input.callable, autonomy: input.autonomy, focus: input.mission.replace(/\.$/, ""),
          color: colors[s.employees.length % colors.length], jobDescriptionId: jdId, monthlyBudgetCents: input.monthlyBudgetCents,
          spentCents: 0, hiredAt: t, lastWorkedAt: undefined, computer: { status: "off", relay: false, log: [] },
        });
        for (const integrationId of input.tools) s.grants.push({ employeeId: eid, integrationId, enabled: true, approval: "writes" });
        memory(s, eid, `Joined the ${s.project.name} team as ${input.title} after ${s.user.name} approved job description version 1.`, "event", "system");
        notify(s, `${input.name} joined the team as ${input.title}`);
      });
      return eid;
    },
    updateEmployee(eid: ID, patch: Partial<Pick<Employee, "name" | "title" | "focus" | "autonomy" | "monthlyBudgetCents" | "callable" | "managerId" | "webAccess">>) {
      store.mutate((s) => Object.assign(emp(s, eid)!, patch));
    },
    pauseEmployee(eid: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.status !== "active") return;
        e.status = "paused";
        e.presence = "idle";
        for (const t of s.tasks.filter((t) => t.assigneeId === eid)) {
          for (const r of t.runs.filter((r) => r.status === "running" || r.status === "waiting_approval")) {
            r.status = "cancelled"; r.finishedAt = now(); step(r, "error", "Cancelled because the employee was paused");
            t.status = "todo";
          }
        }
      });
    },
    resumeEmployee(eid: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.status !== "paused") return;
        e.status = "active";
        e.presence = "working";
        e.lastWorkedAt = now();
      });
    },
    /** Fire an employee. Open tasks move to `reassignTo` (or become unassigned). */
    fireEmployee(eid: ID, reassignTo?: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.status === "fired") return;
        e.status = "fired"; e.presence = "idle"; e.callable = false; e.firedAt = now();
        e.computer = { status: "off", relay: false, log: e.computer.log };
        for (const t of s.tasks.filter((t) => t.assigneeId === eid && t.status !== "done")) {
          for (const r of t.runs.filter((r) => r.status === "running" || r.status === "waiting_approval")) {
            r.status = "cancelled"; r.finishedAt = now(); step(r, "error", "Cancelled because the employee was fired");
          }
          t.assigneeId = reassignTo;
          if (t.status === "in_progress" || t.status === "waiting_approval") t.status = "todo";
        }
        s.approvals.filter((a) => a.employeeId === eid && a.status === "pending").forEach((a) => (a.status = "rejected"));
        s.grants.filter((g) => g.employeeId === eid).forEach((g) => (g.enabled = false));
        for (const sub of s.employees.filter((x) => x.parentId === eid)) sub.presence = "idle";
        for (const r of s.employees.filter((x) => x.managerId === eid)) r.managerId = e.managerId;
        memory(s, eid, `Was let go from the ${s.project.name} team by ${s.user.name}.`, "event", "system");
      });
    },
    rehireEmployee(eid: ID, managerId?: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.status !== "fired") return;
        e.status = "active"; e.presence = "idle"; e.callable = true; e.firedAt = undefined; e.managerId = managerId;
        s.grants.filter((g) => g.employeeId === eid).forEach((g) => (g.enabled = true));
        memory(s, eid, `Rejoined the ${s.project.name} team after ${s.user.name} rehired them.`, "event", "system");
        notify(s, `${e.name} was rehired`);
      });
    },

    // memory
    addMemory(eid: ID, content: string, type: MemoryType = "fact") {
      store.mutate((s) => memory(s, eid, content.trim(), type, "manual"));
    },
    updateMemory(mid: ID, content: string) {
      store.mutate((s) => {
        const m = s.memories.find((m) => m.id === mid);
        if (m) { m.content = content.trim(); m.editedAt = now(); }
      });
    },
    deleteMemory(mid: ID) {
      store.mutate((s) => { s.memories = s.memories.filter((m) => m.id !== mid); });
    },
    togglePinMemory(mid: ID) {
      store.mutate((s) => { const m = s.memories.find((m) => m.id === mid); if (m) m.pinned = !m.pinned; });
    },

    // job descriptions
    saveJobDescriptionDraft(jdId: ID, content: string) {
      store.mutate((s) => {
        const jd = s.jobDescriptions.find((j) => j.id === jdId)!;
        const latest = jd.versions[jd.versions.length - 1];
        if (latest.status === "draft") { latest.content = content; latest.createdAt = now(); }
        else jd.versions.push({ version: latest.version + 1, content, status: "draft", createdAt: now() });
      });
    },
    submitJobDescription(jdId: ID) {
      store.mutate((s) => {
        const jd = s.jobDescriptions.find((j) => j.id === jdId)!;
        const latest = jd.versions[jd.versions.length - 1];
        if (latest.status === "draft") latest.status = "pending_approval";
      });
    },
    approveJobDescription(jdId: ID) {
      store.mutate((s) => {
        const jd = s.jobDescriptions.find((j) => j.id === jdId)!;
        const latest = jd.versions[jd.versions.length - 1];
        if (latest.status !== "draft" && latest.status !== "pending_approval") return;
        jd.versions.forEach((v) => { if (v.status === "approved") v.status = "superseded"; });
        latest.status = "approved"; latest.approvedAt = now(); latest.approvedBy = s.user.name;
        const h1 = latest.content.match(/^#\s+(.+)$/m);
        if (h1) jd.title = h1[1].trim();
        for (const e of s.employees.filter((e) => e.jobDescriptionId === jdId)) {
          memory(s, e.id, `${s.user.name} approved job description version ${latest.version}.`, "event", "system");
        }
      });
    },
    rejectJobDescription(jdId: ID) {
      store.mutate((s) => {
        const jd = s.jobDescriptions.find((j) => j.id === jdId)!;
        const latest = jd.versions[jd.versions.length - 1];
        if (latest.status === "pending_approval") latest.status = "draft";
      });
    },

    // tools
    setGrant(eid: ID, integrationId: ID, enabled: boolean) {
      store.mutate((s) => {
        const g = s.grants.find((g) => g.employeeId === eid && g.integrationId === integrationId);
        if (g) g.enabled = enabled;
        else s.grants.push({ employeeId: eid, integrationId, enabled, approval: "writes" });
      });
    },
    setGrantApproval(eid: ID, integrationId: ID, approval: ApprovalRule) {
      store.mutate((s) => {
        const g = s.grants.find((g) => g.employeeId === eid && g.integrationId === integrationId);
        if (g) g.approval = approval;
      });
    },
    connectIntegration(integrationId: ID) {
      store.mutate((s) => {
        const i = s.integrations.find((i) => i.id === integrationId);
        if (i) i.status = "connected";
      });
    },
    disconnectIntegration(integrationId: ID) {
      store.mutate((s) => {
        const i = s.integrations.find((i) => i.id === integrationId);
        if (i) i.status = "disconnected";
        s.grants.filter((g) => g.integrationId === integrationId).forEach((g) => (g.enabled = false));
      });
    },

    // conversations
    startConversation(participantIds: ID[], type: "chat" | "call"): ID {
      const cid = id("conv");
      store.mutate((s) => {
        s.conversations.unshift({ id: cid, type, participantIds, startedAt: now(), archived: false, ticketIds: [], messages: [] });
      });
      const first = emp(S(), participantIds[0]);
      if (first && type === "call") {
        schedule(() => store.mutate((s) => {
          const c = s.conversations.find((c) => c.id === cid);
          if (c && !c.endedAt) c.messages.push({ id: id("msg"), sender: first.id, content: `Hey ${s.user.name}! How is it going?`, at: now(), kind: "text" });
        }), 400);
      }
      return cid;
    },
    sendMessage(cid: ID, text: string) {
      const content = text.trim();
      if (!content) return;
      store.mutate((s) => {
        const c = s.conversations.find((c) => c.id === cid);
        c?.messages.push({ id: id("msg"), sender: "user", content, at: now(), kind: "text" });
      });
      schedule(() => actions.agentRespond(cid, content), 600);
    },
    /** Demo-mode responder; the real runtime streams replies over Socket.IO. */
    agentRespond(cid: ID, text: string) {
      store.mutate((s) => {
        const c = s.conversations.find((c) => c.id === cid);
        if (!c || c.endedAt) return;
        const participants = c.participantIds.map((p) => emp(s, p)).filter((e): e is Employee => !!e && e.status === "active");
        const responderId = pickResponder(text, participants);
        const responder = participants.find((p) => p.id === responderId);
        const say = (sender: ID, content: string, kind: "text" | "action" = "text") => c.messages.push({ id: id("msg"), sender, content, at: now(), kind });
        if (!responder) { say("system", "Nobody in this conversation can respond right now.", "action"); return; }
        const candidates = s.employees.filter((e) => e.status === "active" && e.callable && !c.participantIds.includes(e.id));
        const intent = parseIntent(text, candidates);
        if (intent.kind === "add_participant") {
          const joiner = emp(s, intent.employeeId)!;
          say(responder.id, "Sure thing, on it.");
          c.participantIds.push(joiner.id);
          say(joiner.id, `${joiner.name} joined the conversation`, "action");
          say(joiner.id, `Hey ${s.user.name}, ${joiner.name} here. Ready to help with ${lowerFirst(joiner.focus || joiner.title)}. What do you need?`);
        } else if (intent.kind === "create_ticket") {
          const number = Math.max(0, ...s.tasks.map((t) => t.number)) + 1;
          const tid = id("task");
          s.tasks.push({ id: tid, number, title: intent.title, description: `Created from a ${c.type} with ${participants.map((p) => p.name).join(", ")}.\n\n> ${text}`, status: "todo", priority: "medium", assigneeId: responder.id, createdAt: now(), source: c.type === "call" ? "call" : "chat", runs: [], comments: [], order: number });
          c.ticketIds.push(tid);
          say(responder.id, `Created ${s.project.key}-${number} “${intent.title}”`, "action");
          say(responder.id, `Done — I created ${s.project.key}-${number} and put it on the board. I'll pick it up next.`);
        } else if (intent.kind === "status") {
          const count = (st: TaskStatus) => s.tasks.filter((t) => t.status === st).length;
          const pending = s.approvals.filter((a) => a.status === "pending").length;
          say(responder.id, `Quick update: ${count("in_progress")} in progress, ${count("needs_review")} waiting for your review, ${pending} waiting for your approval, ${count("done")} done.`);
        } else {
          say(responder.id, "Got it, I'll keep that in mind. Want me to turn it into a ticket?");
        }
        responder.lastWorkedAt = now();
      });
    },
    addParticipant(cid: ID, eid: ID) {
      store.mutate((s) => {
        const c = s.conversations.find((c) => c.id === cid);
        const e = emp(s, eid);
        if (!c || !e || c.participantIds.includes(eid)) return;
        c.participantIds.push(eid);
        c.messages.push({ id: id("msg"), sender: eid, content: `${e.name} joined the conversation`, at: now(), kind: "action" });
      });
    },
    endConversation(cid: ID) {
      store.mutate((s) => {
        const c = s.conversations.find((c) => c.id === cid);
        if (c && !c.endedAt) c.endedAt = now();
      });
    },
    createTicketFromConversation(cid: ID, title: string, assigneeId?: ID): ID {
      const tid = actions.createTask({ title, assigneeId, source: "chat", description: "Created from a conversation." });
      store.mutate((s) => {
        const c = s.conversations.find((c) => c.id === cid);
        const t = s.tasks.find((t) => t.id === tid)!;
        if (c) {
          c.ticketIds.push(tid);
          if (c.type === "call") t.source = "call";
          c.messages.push({ id: id("msg"), sender: assigneeId ?? c.participantIds[0], content: `Created ${s.project.key}-${t.number} “${title}”`, at: now(), kind: "action" });
        }
      });
      return tid;
    },
    archiveEmployeeChats(eid: ID) {
      store.mutate((s) => s.conversations.filter((c) => c.participantIds.includes(eid)).forEach((c) => (c.archived = true)));
    },
    archiveAllChats() {
      store.mutate((s) => s.conversations.forEach((c) => (c.archived = true)));
    },

    // tasks
    createTask(input: TaskInput): ID {
      const tid = id("task");
      store.mutate((s) => {
        const number = Math.max(0, ...s.tasks.map((t) => t.number)) + 1;
        s.tasks.push({
          id: tid, number, title: input.title.trim(), description: input.description ?? "", status: input.status ?? "todo",
          priority: input.priority ?? "none", assigneeId: input.assigneeId, dueAt: input.dueAt, createdAt: now(),
          source: input.source ?? "manual", runs: [], comments: [], order: number,
        });
      });
      return tid;
    },
    updateTask(tid: ID, patch: Partial<Pick<Task, "title" | "description" | "priority" | "assigneeId" | "dueAt" | "labels" | "sprintId">>) {
      store.mutate((s) => Object.assign(s.tasks.find((t) => t.id === tid)!, patch));
    },
    moveTask(tid: ID, status: TaskStatus) {
      const before = S().tasks.find((t) => t.id === tid);
      if (!before || before.status === status) return;
      store.mutate((s) => {
        const t = s.tasks.find((t) => t.id === tid)!;
        t.status = status;
        t.order = Math.max(0, ...s.tasks.filter((x) => x.status === status).map((x) => x.order)) + 1;
      });
      const t = S().tasks.find((x) => x.id === tid)!;
      const assignee = t.assigneeId ? emp(S(), t.assigneeId) : undefined;
      if (status === "in_progress" && assignee?.status === "active" && !t.runs.some((r) => r.status === "running" || r.status === "waiting_approval")) {
        actions.startRun(tid);
      }
    },
    deleteTask(tid: ID) {
      store.mutate((s) => { s.tasks = s.tasks.filter((t) => t.id !== tid); s.approvals = s.approvals.filter((a) => a.taskId !== tid); });
    },
    addComment(tid: ID, body: string) {
      store.mutate((s) => s.tasks.find((t) => t.id === tid)?.comments.push({ id: id("cmt"), author: "user", body: body.trim(), at: now() }));
    },
    /** Start (or retry) an agent run for a task. Returns the run id, or an error message. */
    startRun(tid: ID): { runId?: ID; error?: string } {
      const s0 = S();
      const t0 = s0.tasks.find((t) => t.id === tid);
      if (!t0) return { error: "Task not found" };
      if (s0.killSwitch) return { error: "All employees are stopped (kill switch is on)" };
      const e0 = t0.assigneeId ? emp(s0, t0.assigneeId) : undefined;
      if (!e0) return { error: "Assign the task to an AI employee first" };
      if (e0.status !== "active") return { error: `${e0.name} is ${e0.status}` };
      if (t0.runs.some((r) => r.status === "running" || r.status === "waiting_approval")) return { error: "A run is already in progress" };
      const runId = id("run");
      let error: string | undefined;
      store.mutate((s) => {
        const t = s.tasks.find((x) => x.id === tid)!;
        const e = emp(s, e0.id)!;
        const run: Run = { id: runId, status: "running", steps: [], startedAt: now(), costCents: 0 };
        t.runs.push(run);
        t.status = "in_progress";
        if (e.spentCents >= e.monthlyBudgetCents) {
          failRun(s, t, run, "Monthly budget reached — raise the budget to continue");
          error = "Monthly budget reached";
          return;
        }
        step(run, "plan", `${e.name} picked up the task`);
        setPresence(s, e.id, "working");
      });
      if (error) return { runId, error };
      scheduleRun(tid, runId);
      return { runId };
    },
    cancelRun(tid: ID) {
      store.mutate((s) => {
        const t = s.tasks.find((t) => t.id === tid);
        const r = t?.runs.find((r) => r.status === "running" || r.status === "waiting_approval");
        if (!t || !r) return;
        r.status = "cancelled"; r.finishedAt = now(); step(r, "error", `Cancelled by ${s.user.name}`);
        t.status = "todo";
        s.approvals.filter((a) => a.runId === r.id && a.status === "pending").forEach((a) => (a.status = "rejected"));
        setPresence(s, t.assigneeId, "idle");
      });
    },
    reviewTask(tid: ID, decision: "accept" | "changes", note?: string) {
      store.mutate((s) => {
        const t = s.tasks.find((t) => t.id === tid);
        if (!t) return;
        if (note?.trim()) t.comments.push({ id: id("cmt"), author: "user", body: note.trim(), at: now() });
        t.status = decision === "accept" ? "done" : "todo";
      });
      if (decision === "changes") actions.startRun(tid);
    },

    // approvals
    decideApproval(aid: ID, decision: "approved" | "rejected", editedPayload?: string) {
      const a0 = S().approvals.find((a) => a.id === aid);
      if (!a0 || a0.status !== "pending") return;
      let resume = false;
      store.mutate((s) => {
        const a = s.approvals.find((a) => a.id === aid)!;
        a.status = decision; a.decidedAt = now();
        if (editedPayload !== undefined) a.payload = editedPayload;
        const { task, run } = findRun(s, a.taskId, a.runId);
        if (!task || !run || run.status !== "waiting_approval") return;
        const e = emp(s, a.employeeId)!;
        if (decision === "approved") {
          run.status = "running";
          task.status = "in_progress";
          setPresence(s, e.id, "working");
          executeWrite(s, task, run, e, a.integrationId, a.toolName, true);
          resume = true;
        } else {
          failRun(s, task, run, `Action rejected by ${s.user.name}`);
        }
      });
      if (resume) scheduleFinish(a0.taskId, a0.runId);
    },

    // activity
    rollbackActivity(actId: ID) {
      store.mutate((s) => {
        const a = s.activities.find((a) => a.id === actId);
        if (!a || a.rollback !== "available") return;
        a.rollback = "rolled_back";
        s.activities.unshift({ id: id("act"), employeeId: a.employeeId, integrationId: a.integrationId, summary: `Rolled back: ${a.summary}`, at: now(), rollback: "none" });
      });
    },
    setKillSwitch(on: boolean) {
      store.mutate((s) => {
        s.killSwitch = on;
        if (!on) return;
        for (const t of s.tasks) for (const r of t.runs.filter((r) => r.status === "running" || r.status === "waiting_approval")) {
          r.status = "cancelled"; r.finishedAt = now(); step(r, "error", "Stopped by the kill switch"); t.status = "todo";
        }
        s.approvals.filter((a) => a.status === "pending").forEach((a) => (a.status = "rejected"));
        s.employees.filter((e) => e.status === "active").forEach((e) => (e.presence = "idle"));
      });
    },

    // computer
    startComputer(eid: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.status !== "active" || e.computer.status !== "off") return;
        e.computer.status = "starting";
        e.computer.log.unshift({ at: now(), text: "Provisioning Ubuntu desktop…" });
      });
      schedule(() => store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.computer.status !== "starting") return;
        e.computer.status = "running";
        e.computer.log.unshift({ at: now(), text: "Desktop ready: browser and terminal available" });
      }), 1200);
    },
    stopComputer(eid: ID) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.computer.status === "off") return;
        e.computer.status = "off"; e.computer.relay = false;
        e.computer.log.unshift({ at: now(), text: "Computer stopped" });
      });
    },
    setRelay(eid: ID, on: boolean) {
      store.mutate((s) => {
        const e = emp(s, eid);
        if (!e || e.computer.status !== "running") return;
        e.computer.relay = on;
        e.computer.log.unshift({ at: now(), text: on ? `Relay on — ${e.name} can work on the computer by herself` : "Relay off — view only" });
      });
    },

    // feedback & knowledge
    convertFeedback(fid: ID, assigneeId?: ID): ID | undefined {
      const f = S().feedback.find((f) => f.id === fid);
      if (!f || f.status !== "new") return;
      const tid = actions.createTask({ title: f.body.length > 70 ? `${f.body.slice(0, 67)}…` : f.body, description: `Feedback from ${f.author} (${f.source}):\n\n> ${f.body}`, assigneeId, source: "feedback", status: "backlog" });
      store.mutate((s) => { const x = s.feedback.find((x) => x.id === fid)!; x.status = "converted"; x.taskId = tid; });
      return tid;
    },
    dismissFeedback(fid: ID) {
      store.mutate((s) => { const x = s.feedback.find((x) => x.id === fid); if (x) x.status = "dismissed"; });
    },
    addKnowledge(name: string, kind: "upload" | "url", sizeKb: number) {
      const kid = id("kb");
      store.mutate((s) => s.knowledge.unshift({ id: kid, kind, name, status: "indexing", sizeKb, addedAt: now() }));
      schedule(() => store.mutate((s) => { const k = s.knowledge.find((k) => k.id === kid); if (k) k.status = "ready"; }), 1500);
    },
    removeKnowledge(kid: ID) {
      store.mutate((s) => { s.knowledge = s.knowledge.filter((k) => k.id !== kid); });
    },

    // misc
    updateBrief(brief: string) {
      store.mutate((s) => { s.project.brief = brief; });
    },
    markNotificationsRead() {
      store.mutate((s) => s.notifications.forEach((n) => (n.read = true)));
    },
    resetDemo() {
      store.replace(createSeed(now()));
    },
  };
  return actions;
}

/** Runs persisted mid-flight can't continue after a reload (their timers are gone). */
export function recoverInterruptedRuns(state: AppState, at: number): AppState {
  for (const t of state.tasks) {
    for (const r of t.runs) {
      if (r.status === "running") {
        r.status = "cancelled";
        r.finishedAt = at;
        r.steps.push({ id: `step-recover-${r.id}`, type: "error", label: "Interrupted by a page reload — retry to continue", at });
        t.status = "todo";
      }
    }
  }
  for (const e of state.employees) if (e.computer.status === "starting" || e.computer.status === "stopping") e.computer.status = "off";
  for (const k of state.knowledge) if (k.status === "indexing") k.status = "ready";
  return state;
}

const lowerFirst = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);

export const ALL_INTEGRATION_IDS = INTEGRATIONS.map((i) => i.id);
