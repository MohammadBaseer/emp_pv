"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LuCheck, LuShieldCheck, LuX } from "react-icons/lu";
import { AppTile, Avatar, EmptyState, PageHeader, TimeAgo, toast } from "@/components/ui";
import { routes } from "@/lib/routes";
import { lineDiff } from "@/lib/diff";
import { checkEmail } from "@/lib/email-check";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import type { Approval } from "@/lib/types";
import { agent, decideApproval, isDemo, notifications, proposedSubtasks } from "@/lib/workspace";

export function ApprovalsPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const pending = state.approvals.filter((a) => a.status === "pending");
  const decided = state.approvals.filter((a) => a.status !== "pending").slice(0, 10);
  return (
    <>
      <PageHeader crumb={`${state.project.name} / Approvals`} title="Approvals" subtitle="Your employees ask before risky actions. Review what they want to do, edit it if needed, then decide." />
      {pending.length === 0 ? (
        <div className="card"><EmptyState icon={<LuShieldCheck />} title="Nothing to approve" body={isDemo(state.project.id) ? "When an employee wants to write to one of your apps, the request appears here." : "When an employee asks to add subtasks, remember a note, create a GitHub issue, open a pull request or post in Slack, the request appears here."} /></div>
      ) : (
        <div className="stack">{pending.map((a) => (a.question ? <QuestionCard key={a.id} a={a} projectId={projectId} /> : a.calendar ? <CalendarApprovalCard key={a.id} a={a} projectId={projectId} /> : a.sheet ? <SheetApprovalCard key={a.id} a={a} projectId={projectId} /> : <ApprovalCard key={a.id} a={a} projectId={projectId} />))}</div>
      )}
      {!isDemo(state.project.id) && <EmailChoice projectId={projectId} />}
      {decided.length > 0 && (
        <>
          <h2 className="overline" style={{ margin: "32px 0 12px" }}>Recently decided</h2>
          <div className="card">
            {decided.map((a) => (
              <div key={a.id} className="list-row">
                <span style={{ flex: 1 }}>{a.summary}{a.resultUrl && <> · <a className="link-btn" href={a.resultUrl} target="_blank" rel="noreferrer">{a.slack ? "Open in Slack" : a.linear ? "Open in Linear" : a.notion ? "Open in Notion" : a.email ? "Open in Gmail" : a.calendar ? "Open in Calendar" : a.sheet ? "Open in Sheets" : a.gitlab ? "Open on GitLab" : a.facebook ? "Open on Facebook" : a.instagram ? "Open on Instagram" : "Open on GitHub"}</a></>}</span>
                <span className={`badge ${a.status === "approved" ? "success" : a.status === "expired" ? "warning" : "danger"}`}>{a.automatic ? "saved without asking" : a.status === "expired" ? "expired, nobody decided" : a.question && a.status === "approved" ? "answered" : a.status}</span>
                <span className="small faint"><TimeAgo at={a.decidedAt} /></span>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** The person's own choice, for this organization. Not shown to viewers, who get none. */
function EmailChoice({ projectId }: { projectId: string }) {
  const [choice, setChoice] = useState<Awaited<ReturnType<typeof notifications.load>>>();
  useEffect(() => {
    // Wrapped, so that a workspace that is not loaded yet only hides the box.
    Promise.resolve().then(notifications.load).then(setChoice, () => {});
  }, [projectId]);
  if (!choice?.canDecide) return null;
  const change = async (approvalEmails: boolean) => {
    try {
      setChoice(await notifications.save(approvalEmails));
      toast(approvalEmails ? "You will be emailed" : "Emails turned off");
    } catch (error) {
      toast((error as Error).message, "error");
    }
  };
  return (
    <div style={{ marginTop: 20 }}>
      <label className="row small">
        <input type="checkbox" checked={choice.approvalEmails} onChange={(ev) => change(ev.target.checked)} />
        Email me when a request is waiting for me in this organization
      </label>
      {!choice.emailSetUp && <p className="small faint" style={{ margin: "4px 0 0" }}>This server has no email set up, so nothing is sent yet.</p>}
    </div>
  );
}

const LINE = {
  added: { mark: "+", label: "added", background: "rgba(34,160,90,.16)" },
  removed: { mark: "-", label: "removed", background: "rgba(220,60,60,.16)" },
  same: { mark: " ", label: undefined, background: undefined },
};

/** What a pull request does to one file. `before` is null for a new file, and missing on old requests. */
function FileChange({ before, after }: { before?: string | null; after: string }) {
  const lines = lineDiff(before ?? "", after);
  const count = (kind: "added" | "removed") => lines.filter((l) => l.kind === kind).length;
  const summary = before === undefined ? "The earlier content was not recorded, so every line is shown as added."
    : before === null ? "New file."
    : before === "" ? `The file is empty now. ${count("added")} lines added.`
    : `${count("added")} lines added, ${count("removed")} removed.`;
  return (
    <>
      <p className="small muted" style={{ margin: "6px 0" }}>{summary}</p>
      <pre className="mono small" style={{ maxHeight: 320, overflow: "auto", whiteSpace: "pre-wrap" }}>
        {lines.map((l, i) => (
          <div key={i} data-change={LINE[l.kind].label} style={{ background: LINE[l.kind].background }}>{LINE[l.kind].mark} {l.text}</div>
        ))}
      </pre>
    </>
  );
}

/** A drafted calendar event: its title, times, place and description can be edited before it is added. */
function CalendarApprovalCard({ a, projectId }: { a: Approval; projectId: string }) {
  const state = useAppState();
  const e = byId(state, a.employeeId);
  const task = state.tasks.find((t) => t.id === a.taskId);
  const event = a.calendar!;
  const [title, setTitle] = useState(event.title);
  const [start, setStart] = useState(event.start);
  const [end, setEnd] = useState(event.end);
  const [location, setLocation] = useState(event.location);
  const [description, setDescription] = useState(a.payload);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const mayDecide = a.canDecide !== false;
  const edited = title !== event.title || start !== event.start || end !== event.end || location !== event.location || description !== a.payload;
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setFailure("");
    try {
      await decideApproval(a.id, decision, decision === "approve" && edited ? { title, body: description, start, end, location } : undefined, "calendar");
      toast(decision === "reject" ? "Request rejected" : edited ? "Edited and approved" : "Approved");
    } catch (error) {
      // Stays on the card: these messages are long and say what to do.
      setFailure((error as Error).message);
    }
    setBusy(false);
  };
  const field = (id: string, label: string, value: string, set: (v: string) => void, placeholder?: string) => (
    <div className="field" style={{ marginBottom: 10 }}>
      <label htmlFor={`${id}-${a.id}`}>{label}</label>
      <input id={`${id}-${a.id}`} className="input" value={value} readOnly={!mayDecide} placeholder={placeholder} onChange={(ev) => set(ev.target.value)} />
    </div>
  );
  return (
    <article className="card card-pad" data-testid="approval-card">
      <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        {e && <Avatar employee={e} size={38} />}
        <div style={{ flex: 1 }}>
          <strong style={{ color: "var(--text-strong)" }}>{a.summary}</strong>
          <div className="small muted">
            {task && <Link className="link-btn" href={`${routes.kanban(projectId)}?task=${task.id}`}>{taskKey(state, task)} {task.title}</Link>} · waiting <TimeAgo at={a.createdAt} />
            {a.expiresAt && <> · expires {new Date(a.expiresAt).toLocaleDateString()} if nobody decides</>}
          </div>
        </div>
      </div>
      {field("event-title", "Event title", title, setTitle)}
      {field("event-start", "Starts (date and time with a UTC offset, like 2026-12-10T15:00:00+01:00)", start, setStart)}
      {field("event-end", "Ends", end, setEnd)}
      {field("event-location", "Place (optional)", location, setLocation)}
      <div className="field">
        <label htmlFor={`event-text-${a.id}`}>Description (you can edit it)</label>
        <textarea id={`event-text-${a.id}`} className="textarea mono" value={description} readOnly={!mayDecide} onChange={(ev) => setDescription(ev.target.value)} />
      </div>
      <p className="small muted">{mayDecide ? `This will be added to the calendar of ${event.account ?? "the connected Google account"}. Nobody is invited.` : "Only an admin or owner can decide this."}</p>
      {failure && <p className="error-text" role="alert">{failure}</p>}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
        <button className="btn btn-ghost" disabled={busy || !mayDecide} onClick={() => decide("reject")}><LuX /> Reject</button>
        <button className="btn btn-primary" disabled={busy || !title.trim() || !start.trim() || !end.trim() || !mayDecide} onClick={() => decide("approve")}>
          <LuCheck /> {edited ? "Approve edited" : "Approve"}
        </button>
      </div>
    </article>
  );
}

/** An employee's question. The answer becomes a comment on the task, and by default the employee carries on. */
function QuestionCard({ a, projectId }: { a: Approval; projectId: string }) {
  const state = useAppState();
  const e = byId(state, a.employeeId);
  const task = state.tasks.find((t) => t.id === a.taskId);
  const [answer, setAnswer] = useState("");
  const [carryOn, setCarryOn] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const mayDecide = a.canDecide !== false;
  // A task with another request waiting cannot start a run yet.
  const canContinue = !state.approvals.some((other) => other.id !== a.id && other.taskId === a.taskId && other.status === "pending");
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setFailure("");
    try {
      await decideApproval(a.id, decision, decision === "approve" ? answer.trim() : undefined, "question");
      toast(decision === "reject" ? "Question dismissed" : "Answer sent");
      if (decision === "approve" && canContinue && carryOn) {
        await agent.start(a.taskId, true).catch((error: Error) => toast(`Answered, but the work did not continue: ${error.message}`, "error"));
      }
    } catch (error) {
      setFailure((error as Error).message);
    }
    setBusy(false);
  };
  return (
    <article className="card card-pad" data-testid="approval-card">
      <div className="row" style={{ marginBottom: 14, flexWrap: "wrap" }}>
        {e && <Avatar employee={e} size={38} />}
        <div style={{ flex: 1 }}>
          <strong style={{ color: "var(--text-strong)" }}>{e?.name ?? "The employee"} has a question</strong>
          <div className="small muted">
            {task && <Link className="link-btn" href={`${routes.kanban(projectId)}?task=${task.id}`}>{taskKey(state, task)} {task.title}</Link>} · waiting <TimeAgo at={a.createdAt} />
            {a.expiresAt && <> · expires {new Date(a.expiresAt).toLocaleDateString()} if nobody answers</>}
          </div>
        </div>
      </div>
      <p style={{ whiteSpace: "pre-wrap" }}>{a.question!.question}</p>
      <div className="field">
        <label htmlFor={`answer-${a.id}`}>Your answer (saved as a comment on the task; do not write passwords or keys)</label>
        <textarea id={`answer-${a.id}`} className="textarea" value={answer} readOnly={!mayDecide} maxLength={5000} onChange={(ev) => setAnswer(ev.target.value)} />
      </div>
      {!mayDecide && <p className="small muted">You can read this, but your role cannot answer it.</p>}
      {failure && <p className="error-text" role="alert">{failure}</p>}
      {canContinue && mayDecide && (
        <label className="row small" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={carryOn} onChange={(ev) => setCarryOn(ev.target.checked)} />
          After my answer, let {e?.name ?? "the employee"} continue the task (uses one run)
        </label>
      )}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
        <button className="btn btn-ghost" disabled={busy || !mayDecide} onClick={() => decide("reject")}><LuX /> Dismiss</button>
        <button className="btn btn-primary" disabled={busy || !answer.trim() || !mayDecide} onClick={() => decide("approve")}><LuCheck /> Send answer</button>
      </div>
    </article>
  );
}

/** A column's letters: 1 is A, 27 is AA. */
const columnLetters = (n: number): string => (n > 26 ? columnLetters(Math.floor((n - 1) / 26)) : "") + String.fromCharCode(65 + ((n - 1) % 26));

/** A drafted spreadsheet change, shown as cells. Their text can be edited; an update also shows what it replaces. */
function SheetApprovalCard({ a, projectId }: { a: Approval; projectId: string }) {
  const state = useAppState();
  const e = byId(state, a.employeeId);
  const task = state.tasks.find((t) => t.id === a.taskId);
  const change = a.sheet!;
  const [rows, setRows] = useState(change.rows);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const mayDecide = a.canDecide !== false;
  const edited = JSON.stringify(rows) !== JSON.stringify(change.rows);
  const update = change.action === "update";
  // An update starts at its cell; new rows start in column A, below what is there.
  const [, letters = "A", number = "1"] = /^([A-Z]+)([0-9]+)$/.exec(change.cell) ?? [];
  const firstColumn = [...letters].reduce((n, letter) => n * 26 + letter.charCodeAt(0) - 64, 0);
  const columns = Array.from({ length: Math.max(...change.rows.map((r) => r.length)) }, (_, i) => columnLetters(firstColumn + i));
  const rowName = (i: number) => (update ? String(Number(number) + i) : `New ${i + 1}`);
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setFailure("");
    try {
      await decideApproval(a.id, decision, decision === "approve" && edited ? { title: "", body: "", rows } : undefined, "sheet");
      toast(decision === "reject" ? "Request rejected" : edited ? "Edited and approved" : "Approved");
    } catch (error) {
      // Stays on the card: these messages are long and say what to do.
      setFailure((error as Error).message);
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
            {a.expiresAt && <> · expires {new Date(a.expiresAt).toLocaleDateString()} if nobody decides</>}
          </div>
        </div>
      </div>
      <p className="small muted">{update ? "Cells to replace" : "Rows to add at the bottom"} in the tab <strong>{change.tab}</strong> of <strong>{change.spreadsheetTitle}</strong>. You can edit the text.</p>
      <div className="sheet-wrap">
        <table className="sheet-grid">
          <thead>
            <tr><th scope="col">Row</th>{columns.map((c) => <th key={c} scope="col">{c}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((row, r) => (
              <tr key={r}>
                <th scope="row">{rowName(r)}</th>
                {row.map((cell, c) => {
                  const old = change.before?.[r]?.[c] ?? "";
                  return (
                    <td key={c}>
                      <input className="input" aria-label={`Row ${rowName(r)}, column ${columns[c]}`} value={cell} readOnly={!mayDecide} maxLength={500}
                        onChange={(ev) => setRows(rows.map((x, i) => (i === r ? x.map((v, j) => (j === c ? ev.target.value : v)) : x)))} />
                      {update && old !== cell && <span className="small muted">was: {old || "(empty)"}</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small muted">{mayDecide ? "Cells are written as plain text, so formulas are not run." : "Only an admin or owner can decide this."}</p>
      {failure && <p className="error-text" role="alert">{failure}</p>}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 14 }}>
        <button className="btn btn-ghost" disabled={busy || !mayDecide} onClick={() => decide("reject")}><LuX /> Reject</button>
        <button className="btn btn-primary" disabled={busy || !mayDecide} onClick={() => decide("approve")}>
          <LuCheck /> {edited ? "Approve edited" : "Approve"}
        </button>
      </div>
    </article>
  );
}

function ApprovalCard({ a, projectId }: { a: Approval; projectId: string }) {
  const state = useAppState();
  const e = byId(state, a.employeeId);
  const task = state.tasks.find((t) => t.id === a.taskId);
  const integ = state.integrations.find((i) => i.id === a.integrationId);
  const [payload, setPayload] = useState(a.payload);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState("");
  const [carryOn, setCarryOn] = useState(false);
  // A task with another request waiting cannot start a run yet.
  const canContinue = !isDemo(state.project.id) && !state.approvals.some((other) => other.id !== a.id && other.taskId === a.taskId && other.status === "pending");
  const [title, setTitle] = useState((a.issue ?? a.pull ?? a.linear ?? a.gitlab ?? a.notion ?? (a.email && { title: a.email.subject }))?.title ?? "");
  // An issue or a pull request: both have a title and a text.
  const [to, setTo] = useState(a.email?.to ?? "");
  const [cc, setCc] = useState(a.email?.cc ?? "");
  const [bcc, setBcc] = useState(a.email?.bcc ?? "");
  const written = a.issue ?? a.pull ?? a.linear ?? a.gitlab ?? a.notion ?? (a.email && { title: a.email.subject });
  const remember = a.toolName === "propose_memory";
  // A message or post: its text is what there is to edit.
  const posting = !!(a.slack || a.facebook || a.instagram);
  const [imageUrl, setImageUrl] = useState(a.instagram?.imageUrl ?? "");
  const subtasks = !isDemo(state.project.id) && !written && !remember && !posting;
  const edited = payload !== a.payload || (!!a.instagram && imageUrl !== a.instagram.imageUrl) || (!!written && title !== written.title) || (!!a.email && (to !== a.email.to || cc !== a.email.cc || bcc !== a.email.bcc));
  const mail = a.email ? checkEmail({ to, cc, bcc, subject: title, body: payload }) : undefined;
  // Still in one of the fields after any edit.
  const addressed = `${to},${cc},${bcc}`.toLowerCase().split(/[,;]/).map((x) => x.trim());
  const unknown = (a.newRecipients ?? []).filter((address) => addressed.includes(address.toLowerCase()));
  // A message shows once the person has changed or left that field, so a fresh card is not covered in warnings.
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const touch = (field: string) => setSeen((s) => (s[field] ? s : { ...s, [field]: true }));
  const empty = a.instagram ? !imageUrl.trim() : mail ? !mail.ok : written ? !title.trim() : !payload.trim();
  // The demo has no roles: everything can be decided there.
  const mayDecide = a.canDecide !== false;
  const details = subtasks ? proposedSubtasks(a.id).filter((s) => s.description || s.assigneeName) : [];
  const decide = async (decision: "approve" | "reject") => {
    setBusy(true);
    setFailure("");
    try {
      await decideApproval(a.id, decision, decision === "approve" && edited ? (a.instagram ? { title: "", body: payload, imageUrl } : written ? { title, body: payload, to: a.email ? to : undefined, cc: a.email ? cc : undefined, bcc: a.email ? bcc : undefined } : payload) : undefined, remember ? "memory" : a.slack ? "slack" : a.facebook ? "facebook" : a.instagram ? "instagram" : a.linear ? "linear" : a.gitlab ? "gitlab" : a.notion ? "notion" : a.email ? "email" : a.pull ? "pull" : "issue");
      toast(decision === "reject" ? "Request rejected" : edited ? "Edited and approved" : "Approved");
      if (decision === "approve" && canContinue && carryOn) {
        // The approval stands even if the next run cannot start, for example at the daily limit.
        await agent.start(a.taskId, true).catch((error: Error) => toast(`Approved, but the work did not continue: ${error.message}`, "error"));
      }
    } catch (error) {
      // Stays on the card: these messages are long and say what to do.
      setFailure((error as Error).message);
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
            {a.expiresAt && <> · expires {new Date(a.expiresAt).toLocaleDateString()} if nobody decides</>}
          </div>
        </div>
        {integ && <span className="row small muted"><AppTile integration={integ} size="sm" /> {integ.name} · {a.toolName}</span>}
      </div>
      {a.email && (
        <>
          {unknown.length > 0 && (
            <div role="alert" data-testid="new-recipients" style={{ border: "2px solid var(--danger)", borderRadius: 8, padding: "10px 12px", marginBottom: 12 }}>
              <strong>{unknown.length === 1 ? "New recipient" : "New recipients"}: {unknown.join(", ")}</strong>
              <div className="small">Your organization has never sent an email to {unknown.length === 1 ? "this address" : "these addresses"} from Uswah. Check that you meant it: text the employee read, such as an incoming email, can try to get information sent to a stranger.</div>
            </div>
          )}
          {([
            ["to", `To (separate several addresses with commas; the email is sent from ${a.email.from ?? "the connected Gmail account"})`, to, setTo],
            ["cc", "Cc (copied openly; everyone sees these addresses)", cc, setCc],
            ["bcc", "Bcc (copied secretly; the others do not see these addresses)", bcc, setBcc],
          ] as const).map(([field, label, value, set]) => {
            const problem = seen[field] || value.trim() ? mail?.[field] : undefined;
            const note = problem ? undefined : mail?.hints[field];
            return (
              <div className="field" style={{ marginBottom: 10 }} key={field}>
                <label htmlFor={`${field}-${a.id}`}>{label}</label>
                <input id={`${field}-${a.id}`} className="input" value={value} readOnly={!mayDecide} placeholder={field === "to" ? "name@example.com, other@example.com" : "Optional"}
                  aria-invalid={!!problem} aria-describedby={problem || note ? `${field}-note-${a.id}` : undefined}
                  onChange={(ev) => { set(ev.target.value); touch(field); }} onBlur={() => touch(field)} />
                {problem && <p id={`${field}-note-${a.id}`} className="small error-text" role="alert" style={{ margin: "4px 0 0" }}>{problem}</p>}
                {note && <p id={`${field}-note-${a.id}`} className="small muted" style={{ margin: "4px 0 0" }}>{note}</p>}
              </div>
            );
          })}
          {mail?.total && <p className="small error-text" role="alert" style={{ margin: "0 0 10px" }}>{mail.total}</p>}
        </>
      )}
      {written && (
        <div className="field" style={{ marginBottom: 10 }}>
          <label htmlFor={`title-${a.id}`}>{a.email ? "Subject" : a.notion ? "Page" : a.pull ? "Pull request" : "Issue"} {a.email ? "" : " title for "}{a.email ? "" : a.notion ? "Notion" : a.linear ? `Linear team ${a.linear.team}` : a.gitlab ? `GitLab project ${a.gitlab.project}` : (written as { repo: string }).repo}</label>
          <input id={`title-${a.id}`} className="input" value={title} readOnly={!mayDecide} aria-invalid={!!((seen.subject || title.trim()) && mail?.subject)}
            onChange={(ev) => { setTitle(ev.target.value); touch("subject"); }} onBlur={() => touch("subject")} />
          {(seen.subject || title.trim()) && mail?.subject && <p className="small error-text" role="alert" style={{ margin: "4px 0 0" }}>{mail.subject}</p>}
        </div>
      )}
      {a.instagram && (
        <div className="field" style={{ marginBottom: 10 }}>
          <label htmlFor={`image-${a.id}`}>Picture address (open it to check it before approving)</label>
          <input id={`image-${a.id}`} className="input" value={imageUrl} readOnly={!mayDecide} onChange={(ev) => setImageUrl(ev.target.value)} />
          {imageUrl.startsWith("https://") && <a className="link-btn small" href={imageUrl} target="_blank" rel="noreferrer noopener">Open the picture</a>}
        </div>
      )}
      <div className="field">
        <label htmlFor={`payload-${a.id}`}>{a.slack ? `Message for #${a.slack.channel} (everyone in the channel will see it; you can edit it)` : a.facebook ? `Post for the Facebook Page ${a.facebook.page} (it will be public; you can edit it)` : a.instagram ? `Caption for ${a.instagram.account} (it will be public; you can edit it)` : remember ? `Notes ${e?.name ?? "the employee"} will get on every task, one per line (you can edit them)` : subtasks ? "Subtasks to add, one per line (you can edit them)" : a.email ? "Email text (plain text; you can edit it)" : a.notion ? "Page text (everyone with access to the parent page will see it; you can edit it)" : a.linear ? "Issue description (everyone in the Linear team will see it; you can edit it)" : a.gitlab ? "Issue description (everyone who can see the project on GitLab will see it; you can edit it)" : a.issue ? "Issue text (everyone who can see the repository will see it)" : a.pull ? "Pull request description" : "Content to send (you can edit it)"}</label>
        <textarea id={`payload-${a.id}`} className="textarea mono" value={payload} readOnly={!mayDecide} aria-invalid={!!((seen.body || payload.trim()) && mail?.body)}
          onChange={(ev) => { setPayload(ev.target.value); touch("body"); }} onBlur={() => touch("body")} />
        {(seen.body || payload.trim()) && mail?.body && <p className="small error-text" role="alert" style={{ margin: "4px 0 0" }}>{mail.body}</p>}
      </div>
      {a.pull && (
        <div className="stack" style={{ marginTop: 10 }}>
          <p className="small muted" style={{ margin: 0 }}>Into branch <strong>{a.pull.base}</strong>. Green lines are added and red lines are removed. Nobody has run or tested it.</p>
          {a.pull.files.map((f) => (
            <details key={f.path} open={a.pull!.files.length === 1}>
              <summary className="mono small">{f.path}</summary>
              <FileChange before={f.before} after={f.content} />
            </details>
          ))}
        </div>
      )}
      {details.length > 0 && (
        <ul className="small muted">{details.map((s, i) => <li key={i}><strong>{s.title}</strong>{s.assigneeName ? ` → ${s.assigneeName}` : ""}{s.description ? `: ${s.description}` : ""}</li>)}</ul>
      )}
      {posting && <p className="small muted">{!mayDecide ? "Only an admin or owner can decide this." : a.slack ? "This will be posted in Slack by the app your admin connected." : `This will be published on ${a.facebook ? "Facebook" : "Instagram"} as soon as you approve it.`}</p>}
      {written && (
        <p className="small muted">{mayDecide ? a.email ? `This will be sent from ${a.email.from ?? "the connected Gmail account"}.` : a.notion ? "This will be created in Notion by the integration your admin connected." : a.linear ? "This will be created in Linear as the person whose key your admin connected." : a.gitlab ? "This will be created on GitLab as the account whose token your admin connected." : `This will be ${a.pull ? "opened" : "created"} by the Uswah app on GitHub.` : "Only an admin or owner can decide this."}</p>
      )}
      {failure && <p className="error-text" role="alert">{failure}</p>}
      {canContinue && mayDecide && (
        <label className="row small" style={{ marginTop: 10 }}>
          <input type="checkbox" checked={carryOn} onChange={(ev) => setCarryOn(ev.target.checked)} />
          After approval, let {e?.name ?? "the employee"} continue the task (uses one run)
        </label>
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
