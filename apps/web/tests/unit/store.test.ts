import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { recoverInterruptedRuns } from "../../src/lib/store/actions";
import { orgRoots, reportsOf, subagentsOf } from "../../src/lib/selectors";
import { setup } from "./helpers";

describe("seed data", () => {
  it("builds the org chart: one manager, three reports, eight subagents, one fired", () => {
    const { s } = setup();
    assert.deepEqual(orgRoots(s()).map((e) => e.id), ["nadia"]);
    assert.equal(reportsOf(s(), "nadia").length, 3);
    assert.equal(s().employees.filter((e) => e.kind === "subagent").length, 8);
    assert.equal(subagentsOf(s(), "theo").length, 3);
    assert.equal(s().employees.find((e) => e.id === "quinn")?.status, "fired");
  });
});

describe("employee lifecycle", () => {
  it("hiring creates an approved JD v1, grants, a system memory and an org-chart node", () => {
    const { s, actions } = setup();
    const id = actions.hireEmployee({ name: "Mila", title: "Support Agent", mission: "Answer customers.", responsibilities: ["Reply fast."], managerId: "nadia", tools: ["gmail", "slack"], autonomy: "ask_before_external", monthlyBudgetCents: 5000, callable: true });
    const e = s().employees.find((x) => x.id === id)!;
    assert.equal(e.status, "active");
    const jd = s().jobDescriptions.find((j) => j.id === e.jobDescriptionId)!;
    assert.equal(jd.versions[0].status, "approved");
    assert.deepEqual(s().grants.filter((g) => g.employeeId === id).map((g) => g.integrationId), ["gmail", "slack"]);
    assert.match(s().memories[0].content, /approved job description version 1/);
    assert.ok(reportsOf(s(), "nadia").some((x) => x.id === id));
  });

  it("firing reassigns open tasks, revokes grants and disables calls; rehire restores", () => {
    const { s, actions } = setup();
    const theoTasks = s().tasks.filter((t) => t.assigneeId === "theo" && t.status !== "done").map((t) => t.id);
    actions.fireEmployee("theo", "priya");
    const theo = s().employees.find((e) => e.id === "theo")!;
    assert.equal(theo.status, "fired");
    assert.equal(theo.callable, false);
    assert.ok(theoTasks.every((id) => s().tasks.find((t) => t.id === id)!.assigneeId === "priya"));
    assert.ok(s().grants.filter((g) => g.employeeId === "theo").every((g) => !g.enabled));
    actions.rehireEmployee("theo", "nadia");
    assert.equal(s().employees.find((e) => e.id === "theo")!.status, "active");
    assert.ok(s().grants.filter((g) => g.employeeId === "theo").every((g) => g.enabled));
  });

  it("pausing cancels in-flight runs and resume marks the employee working", () => {
    const { s, actions } = setup();
    const tid = actions.createTask({ title: "Write docs", assigneeId: "jonas" });
    actions.startRun(tid);
    actions.pauseEmployee("jonas");
    const t = s().tasks.find((x) => x.id === tid)!;
    assert.equal(t.runs[0].status, "cancelled");
    assert.equal(t.status, "todo");
    actions.resumeEmployee("jonas");
    assert.equal(s().employees.find((e) => e.id === "jonas")!.presence, "working");
  });
});

describe("agent runs", () => {
  it("pauses for approval on a write action, then finishes after approval", () => {
    const { s, actions, advance } = setup();
    const tid = actions.createTask({ title: "Post release notes", assigneeId: "nadia" });
    actions.startRun(tid);
    advance(3000);
    let t = s().tasks.find((x) => x.id === tid)!;
    assert.equal(t.status, "waiting_approval");
    const approval = s().approvals.find((a) => a.taskId === tid)!;
    assert.equal(approval.status, "pending");
    actions.decideApproval(approval.id, "approved", "Edited text");
    advance(1000);
    t = s().tasks.find((x) => x.id === tid)!;
    assert.equal(t.status, "needs_review");
    assert.equal(t.runs[0].status, "succeeded");
    assert.equal(s().approvals.find((a) => a.id === approval.id)!.payload, "Edited text");
    assert.ok(s().activities[0].summary.includes("NS-"));
  });

  it("runs without approval when autonomy is act_and_report", () => {
    const { s, actions, advance } = setup();
    actions.updateEmployee("theo", { autonomy: "act_and_report" });
    const tid = actions.createTask({ title: "Fix flaky test", assigneeId: "theo" });
    actions.startRun(tid);
    advance(5000);
    assert.equal(s().tasks.find((x) => x.id === tid)!.status, "needs_review");
    assert.equal(s().approvals.filter((a) => a.taskId === tid).length, 0);
  });

  it("rejecting an approval fails the run", () => {
    const { s, actions, advance } = setup();
    const tid = actions.createTask({ title: "Email a customer", assigneeId: "nadia" });
    actions.startRun(tid);
    advance(3000);
    actions.decideApproval(s().approvals[0].id, "rejected");
    const t = s().tasks.find((x) => x.id === tid)!;
    assert.equal(t.status, "failed");
    assert.equal(t.runs[0].status, "failed");
  });

  it("refuses to run when unassigned, fired, over budget or stopped by the kill switch", () => {
    const { s, actions } = setup();
    assert.match(actions.startRun(actions.createTask({ title: "x" })).error!, /Assign/);
    assert.match(actions.startRun(actions.createTask({ title: "x", assigneeId: "quinn" })).error!, /fired/);
    actions.updateEmployee("jonas", { monthlyBudgetCents: 1 });
    const tid = actions.createTask({ title: "x", assigneeId: "jonas" });
    assert.match(actions.startRun(tid).error!, /budget/);
    assert.equal(s().tasks.find((t) => t.id === tid)!.status, "failed");
    actions.setKillSwitch(true);
    assert.match(actions.startRun(actions.createTask({ title: "y", assigneeId: "theo" })).error!, /kill switch/);
  });

  it("moving a card to In progress starts a run", () => {
    const { s, actions } = setup();
    const tid = actions.createTask({ title: "Something", assigneeId: "priya" });
    actions.moveTask(tid, "in_progress");
    assert.equal(s().tasks.find((t) => t.id === tid)!.runs.length, 1);
  });

  it("recovers runs interrupted by a reload", () => {
    const { s, actions } = setup();
    const tid = actions.createTask({ title: "Long job", assigneeId: "priya" });
    actions.startRun(tid);
    const recovered = recoverInterruptedRuns(structuredClone(s()), 1);
    const t = recovered.tasks.find((x) => x.id === tid)!;
    assert.equal(t.runs[0].status, "cancelled");
    assert.equal(t.status, "todo");
  });
});

describe("conversations", () => {
  it("the manager adds a teammate when asked", () => {
    const { s, actions, advance } = setup();
    const cid = actions.startConversation(["nadia"], "call");
    advance(500);
    actions.sendMessage(cid, "Good, thanks. Can you put Theo on the call, please?");
    advance(700);
    const c = s().conversations.find((x) => x.id === cid)!;
    assert.deepEqual(c.participantIds, ["nadia", "theo"]);
    assert.equal(c.messages.at(-1)!.sender, "theo");
  });

  it("creates a ticket from chat and links it to the conversation", () => {
    const { s, actions, advance } = setup();
    const cid = actions.startConversation(["theo"], "chat");
    actions.sendMessage(cid, "Please create a ticket to add CSV export to invoices");
    advance(700);
    const c = s().conversations.find((x) => x.id === cid)!;
    const task = s().tasks.find((t) => t.id === c.ticketIds[0])!;
    assert.equal(task.title, "Add CSV export to invoices");
    assert.equal(task.assigneeId, "theo");
    assert.equal(task.source, "chat");
  });

  it("archives chats for one employee without deleting them", () => {
    const { s, actions } = setup();
    actions.archiveEmployeeChats("nadia");
    const mine = s().conversations.filter((c) => c.participantIds.includes("nadia"));
    assert.ok(mine.length > 0 && mine.every((c) => c.archived));
  });
});

describe("job descriptions & memory", () => {
  it("draft → submit → approve supersedes the previous version and writes a memory", () => {
    const { s, actions } = setup();
    actions.saveJobDescriptionDraft("jd-manager", "# Engineering Lead\n\n## Mission\n\nLead.");
    actions.submitJobDescription("jd-manager");
    assert.equal(s().jobDescriptions.find((j) => j.id === "jd-manager")!.versions[1].status, "pending_approval");
    actions.approveJobDescription("jd-manager");
    const jd = s().jobDescriptions.find((j) => j.id === "jd-manager")!;
    assert.deepEqual(jd.versions.map((v) => v.status), ["superseded", "approved"]);
    assert.equal(jd.title, "Engineering Lead");
    assert.match(s().memories[0].content, /version 2/);
  });

  it("adds, edits, pins and deletes memories", () => {
    const { s, actions } = setup();
    actions.addMemory("theo", "  Prefers small PRs  ", "preference");
    const m = s().memories[0];
    assert.equal(m.content, "Prefers small PRs");
    actions.updateMemory(m.id, "Prefers PRs under 300 lines");
    actions.togglePinMemory(m.id);
    const edited = s().memories.find((x) => x.id === m.id)!;
    assert.ok(edited.editedAt && edited.pinned);
    actions.deleteMemory(m.id);
    assert.equal(s().memories.find((x) => x.id === m.id), undefined);
  });
});

describe("tools, activity, feedback, computer", () => {
  it("disconnecting an integration disables every grant for it", () => {
    const { s, actions } = setup();
    actions.disconnectIntegration("slack");
    assert.ok(s().grants.filter((g) => g.integrationId === "slack").every((g) => !g.enabled));
  });

  it("rolls back an activity once", () => {
    const { s, actions } = setup();
    actions.rollbackActivity("act-1");
    assert.equal(s().activities.find((a) => a.id === "act-1")!.rollback, "rolled_back");
    const count = s().activities.length;
    actions.rollbackActivity("act-1");
    assert.equal(s().activities.length, count);
  });

  it("converts feedback into a backlog task", () => {
    const { s, actions } = setup();
    const tid = actions.convertFeedback("fb-1")!;
    assert.equal(s().tasks.find((t) => t.id === tid)!.status, "backlog");
    assert.equal(s().feedback.find((f) => f.id === "fb-1")!.status, "converted");
  });

  it("starts a computer, enables relay and stops it", () => {
    const { s, actions, advance } = setup();
    actions.startComputer("nadia");
    assert.equal(s().employees.find((e) => e.id === "nadia")!.computer.status, "starting");
    advance(1300);
    actions.setRelay("nadia", true);
    assert.ok(s().employees.find((e) => e.id === "nadia")!.computer.relay);
    actions.stopComputer("nadia");
    assert.equal(s().employees.find((e) => e.id === "nadia")!.computer.status, "off");
  });
});
