"use client";

import clsx from "clsx";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  LuArchive, LuArrowLeft, LuBrain, LuChevronDown, LuChevronRight, LuMessageSquare, LuMonitor, LuPause, LuPencil, LuPhone,
  LuPin, LuPlay, LuPlug, LuPlus, LuPower, LuTrash2, LuUserCheck, LuUserX,
} from "react-icons/lu";
import { AppTile, Avatar, ConfirmDialog, EmptyState, StatusLabel, Switch, Tabs, TimeAgo, toast } from "@/components/ui";
import { JobDescriptionEditor } from "@/features/job-descriptions/JobDescriptionEditor";
import { formatDateTime, money, plural } from "@/lib/format";
import { openConversationWith } from "@/lib/open-conversation";
import { routes } from "@/lib/routes";
import { byId, conversationsWith, STATUS_LABEL, taskKey } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";
import { ui } from "@/lib/ui-store";
import { TeamMemory } from "@/features/employees/TeamMemory";
import { GitHubAccess } from "@/features/tools/GitHubAccess";
import { SlackAccess } from "@/features/tools/SlackAccess";
import { useSlack } from "@/features/tools/useSlack";
import { LinearAccess } from "@/features/tools/LinearAccess";
import { useLinear } from "@/features/tools/useLinear";
import { GitLabAccess } from "@/features/tools/GitLabAccess";
import { useGitLab } from "@/features/tools/useGitLab";
import { MetaAccess } from "@/features/tools/MetaAccess";
import { useMeta } from "@/features/tools/useMeta";
import { NotionAccess } from "@/features/tools/NotionAccess";
import { useNotion } from "@/features/tools/useNotion";
import { GoogleAccessSummary } from "@/features/tools/IntegrationHub";
import { useGitHub } from "@/features/tools/useGitHub";
import type { ApprovalRule, AppState, Autonomy, Employee, MemoryType } from "@/lib/types";
import { team, isDemo, memory } from "@/lib/workspace";
import { AUTONOMY_HELP, AUTONOMY_LABEL, OPEN } from "./shared";

/** Toasts success only once the change is saved, or the reason it was not. */
const run = (change: Promise<unknown>, done?: string) =>
  void change.then(() => done && toast(done), (error: Error) => toast(error.message));

export type ProfileTab = "memory" | "job" | "tools" | "chats" | "computer" | "tasks" | "settings";

export function EmployeeProfile({ projectId, employeeId, initialTab }: { projectId: string; employeeId: string; initialTab?: string }) {
  const state = useAppState();
  const router = useRouter();
  const e = byId(state, employeeId);
  const [tab, setTab] = useState<ProfileTab>((initialTab as ProfileTab) || "memory");
  const [dialog, setDialog] = useState<"fire" | "rehire" | "pause" | null>(null);

  if (!e) {
    return <EmptyState title="Employee not found" body="They may have been removed." action={<Link className="btn btn-secondary" href={routes.employees(projectId)}>All employees</Link>} />;
  }
  const isActive = e.status === "active";
  const showComputer = e.status !== "fired" && e.kind === "teammate";
  const tabs: { id: ProfileTab; label: string }[] = [
    { id: "memory", label: "Long-term memory" },
    { id: "job", label: "Job description" },
    { id: "tools", label: "Tools" },
    { id: "chats", label: "Chat history" },
    ...(showComputer ? [{ id: "computer" as const, label: "Computer" }] : []),
    { id: "tasks", label: "Tasks" },
    { id: "settings", label: "Settings" },
  ];
  const current = tabs.some((t) => t.id === tab) ? tab : "memory";
  const changeTab = (t: ProfileTab) => {
    setTab(t);
    router.replace(routes.employee(projectId, employeeId, t));
  };
  const parent = byId(state, e.parentId);

  return (
    <>
      <Link href={routes.employees(projectId)} className="btn btn-secondary" style={{ marginBottom: 24 }}><LuArrowLeft /> All employees</Link>
      <section className="card card-pad" style={{ display: "flex", alignItems: "center", gap: 28, padding: "32px 40px", marginBottom: 28, flexWrap: "wrap" }}>
        <Avatar employee={e} size={120} />
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 className="page-title" style={{ fontSize: 34 }}>{e.name}</h1>
          <div style={{ fontSize: 18, color: "var(--text)", margin: "6px 0" }}>{e.title}{parent ? ` · reports to ${parent.name}` : ""}</div>
          <div className="muted" data-testid="employee-status-line">
            {e.status === "fired" ? "Fired · no longer on the org chart and cannot be called"
              : e.status === "paused" ? "Paused · not picking up new work"
              : e.focus || `${e.specialty} specialist`}
          </div>
          <div style={{ marginTop: 10 }}><StatusLabel employee={e} /></div>
        </div>
        <div className="row" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
          {isActive && e.callable && (
            <>
              <button className="btn btn-secondary" onClick={() => openConversationWith(e.id, "chat")}><LuMessageSquare /> Chat</button>
              {isDemo(projectId) && <button className="btn btn-primary" onClick={() => openConversationWith(e.id, "call")}><LuPhone /> Call</button>}
            </>
          )}
          {isActive && <button className="btn btn-ghost" onClick={() => setDialog("pause")}><LuPause /> Pause</button>}
          {e.status === "paused" && <button className="btn btn-primary" onClick={() => run(team.resume(e.id), `${e.name} resumed`)}><LuPlay /> Resume</button>}
          {e.status !== "fired" && <button className="btn btn-ghost" style={{ color: "var(--danger)" }} onClick={() => setDialog("fire")}><LuUserX /> Fire</button>}
          {e.status === "fired" && <button className="btn btn-primary" onClick={() => setDialog("rehire")}><LuUserCheck /> Rehire</button>}
        </div>
      </section>

      <Tabs label="Employee sections" tabs={tabs} value={current} onChange={changeTab} />

      {current === "memory" && <MemoryTab e={e} state={state} />}
      {current === "job" && <JobDescriptionEditor key={e.jobDescriptionId} jdId={e.jobDescriptionId} writeFor={e} usedBy={state.employees.filter((x) => x.jobDescriptionId === e.jobDescriptionId).map((x) => x.id)} />}
      {current === "tools" && <ToolsTab e={e} state={state} projectId={projectId} />}
      {current === "chats" && (isDemo(projectId) ? <ChatsTab e={e} state={state} /> : (
        <div className="card"><EmptyState icon={<LuMessageSquare />} title={`Your chat with ${e.name}`} body="One private chat per person. It opens beside the page."
          action={<button className="btn btn-secondary" onClick={() => openConversationWith(e.id, "chat")}>Open chat</button>} /></div>
      ))}
      {current === "computer" && showComputer && <ComputerTab e={e} state={state} />}
      {current === "tasks" && <TasksTab e={e} state={state} projectId={projectId} />}
      {current === "settings" && <SettingsTab e={e} state={state} />}

      {dialog === "pause" && (
        <ConfirmDialog title={`Pause ${e.name}?`} body={`${e.name} stops picking up new work. Runs in progress are cancelled and their tasks go back to To do.`} confirmLabel="Pause" onCancel={() => setDialog(null)} onConfirm={() => { run(team.pause(e.id), `${e.name} paused`); setDialog(null); }} />
      )}
      {dialog === "fire" && <FireDialog e={e} state={state} onClose={() => setDialog(null)} />}
      {dialog === "rehire" && <RehireDialog e={e} state={state} onClose={() => setDialog(null)} />}
    </>
  );
}

function FireDialog({ e, state, onClose }: { e: Employee; state: AppState; onClose: () => void }) {
  const open = state.tasks.filter((t) => t.assigneeId === e.id && OPEN.includes(t.status));
  const others = state.employees.filter((x) => x.id !== e.id && x.status === "active" && x.kind === "teammate");
  const [reassign, setReassign] = useState(e.managerId ?? "");
  return (
    <ConfirmDialog
      title={`Fire ${e.name}?`}
      body={`${e.name} leaves the org chart, can no longer be called and loses access to all tools. Memory and chat history stay readable, and you can rehire later.`}
      confirmLabel={`Fire ${e.name}`}
      danger
      onCancel={onClose}
      onConfirm={() => { run(team.fire(e.id, reassign || undefined), `${e.name} was fired`); ui.closeConversation(); onClose(); }}
    >
      {open.length > 0 && (
        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="reassign">Reassign {plural(open.length, "open task")} to</label>
          <select id="reassign" className="select" value={reassign} onChange={(ev) => setReassign(ev.target.value)}>
            <option value="">Leave unassigned</option>
            {others.map((o) => <option key={o.id} value={o.id}>{o.name} — {o.title}</option>)}
          </select>
        </div>
      )}
    </ConfirmDialog>
  );
}

function RehireDialog({ e, state, onClose }: { e: Employee; state: AppState; onClose: () => void }) {
  const managers = state.employees.filter((x) => x.id !== e.id && x.status === "active" && x.kind === "teammate");
  const [manager, setManager] = useState(managers.find((m) => !m.managerId)?.id ?? "");
  return (
    <ConfirmDialog title={`Rehire ${e.name}?`} body="Their previous tool access is restored and they appear on the org chart again." confirmLabel="Rehire" onCancel={onClose}
      onConfirm={() => { run(team.rehire(e.id, manager || undefined), `${e.name} is back on the team`); onClose(); }}>
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="rehire-manager">Reports to</label>
        <select id="rehire-manager" className="select" value={manager} onChange={(ev) => setManager(ev.target.value)}>
          <option value="">Nobody (top of the org chart)</option>
          {managers.map((m) => <option key={m.id} value={m.id}>{m.name} — {m.title}</option>)}
        </select>
      </div>
    </ConfirmDialog>
  );
}

// ---------- Memory ----------
const MEMORY_TYPES: MemoryType[] = ["preference", "fact", "procedure", "event"];

function MemoryTab({ e, state }: { e: Employee; state: AppState }) {
  const memories = state.memories.filter((m) => m.employeeId === e.id).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  const [type, setType] = useState<MemoryType>("preference");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const demo = isDemo(state.project.id);
  useEffect(() => {
    memory.load(e.id).catch((error: Error) => toast(error.message, "error"));
  }, [e.id]);
  /** Runs a change and shows why if it fails; the text stays in the form then. */
  const save = async (change: Promise<unknown>, done?: string) => {
    try {
      await change;
      if (done) toast(done);
      return true;
    } catch (error) {
      toast((error as Error).message, "error");
      return false;
    }
  };
  const shown = memories.filter((m) => !q || m.content.toLowerCase().includes(q.toLowerCase()));

  return (
    <section>
      <div className="section-head">
        <div>
          <h2><LuBrain /> What {e.name} remembers</h2>
          <p>{demo ? "Preferences learned from working with you. Review, edit or remove any note." : `${e.name} is given all these notes while they are few. When there are many, the pinned ones and those that match the task. Do not put passwords or keys here.`}</p>
        </div>
        <div className="actions">
          {memories.length > 3 && <input className="input" style={{ width: 200 }} placeholder="Search memories" aria-label="Search memories" value={q} onChange={(ev) => setQ(ev.target.value)} />}
          <button className="btn btn-secondary" onClick={() => setAdding(true)}><LuPlus /> Add memory</button>
        </div>
      </div>
      {adding && (
        <div className="card card-pad" style={{ marginBottom: 16 }}>
          <div className="field">
            <label htmlFor="new-memory">New memory</label>
            <textarea id="new-memory" className="textarea" placeholder={`e.g. ${state.user.name} prefers weekly updates on Fridays`} value={text} onChange={(ev) => setText(ev.target.value)} />
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <select aria-label="Memory type" className="select" style={{ width: 180 }} value={type} onChange={(ev) => setType(ev.target.value as MemoryType)}>
              {MEMORY_TYPES.map((t) => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
            </select>
            <div className="spacer" />
            <button className="btn btn-ghost" onClick={() => { setAdding(false); setText(""); }}>Cancel</button>
            <button className="btn btn-primary" disabled={!text.trim()} onClick={async () => { if (await save(memory.add(e.id, text.trim(), type), "Memory added")) { setText(""); setAdding(false); } }}>Save memory</button>
          </div>
        </div>
      )}
      {shown.length === 0 ? (
        <div className="card"><EmptyState icon={<LuBrain />} title={q ? "No memories match" : "Nothing remembered yet"} body={q ? undefined : demo ? `${e.name} will propose memories as you work together. You can also add one yourself.` : `Add a note, for example how you like answers to be written.`} /></div>
      ) : (
        <div className="timeline" data-testid="memory-list">
          {shown.map((m) => (
            <div key={m.id} className={clsx("timeline-item", m.pinned && "pinned")}>
              <div className="card card-pad">
                <div className="row small muted" style={{ marginBottom: 10, flexWrap: "wrap" }}>
                  <span suppressHydrationWarning>{formatDateTime(m.createdAt)}</span>
                  {m.editedAt && <span className="faint" suppressHydrationWarning>Edited {formatDateTime(m.editedAt)}</span>}
                  <span className="badge">{m.type}</span>
                  <span className="badge">{m.source === "manual" ? (demo ? "Added by you" : "Added by your team") : m.source === "system" ? "System" : m.source === "learned" ? "Learned from a correction" : `Learned from ${m.source}`}</span>
                  {m.pinned && <span className="badge warning">Pinned</span>}
                </div>
                {editing === m.id ? (
                  <>
                    <textarea aria-label="Edit memory" className="textarea" value={editText} onChange={(ev) => setEditText(ev.target.value)} />
                    <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>Cancel</button>
                      <button className="btn btn-primary btn-sm" disabled={!editText.trim()} onClick={async () => { if (await save(memory.update(m, editText.trim()), "Memory updated")) setEditing(null); }}>Save</button>
                    </div>
                  </>
                ) : (
                  <>
                    <p style={{ margin: 0, fontSize: 16, color: "var(--text-strong)" }}>{m.content}</p>
                    <div className="row" style={{ justifyContent: "flex-end", gap: 22, marginTop: 14 }}>
                      <button className="link-btn" onClick={() => save(memory.togglePin(m))}><LuPin size={16} /> {m.pinned ? "Unpin" : "Pin"}</button>
                      <button className="link-btn" onClick={() => { setEditing(m.id); setEditText(m.content); }}><LuPencil size={16} /> Edit</button>
                      <button className="link-btn danger" onClick={() => setDeleting(m.id)}><LuTrash2 size={16} /> Delete</button>
                    </div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {!demo && <TeamMemory e={e} />}
      {deleting && (
        <ConfirmDialog title="Delete this memory?" body={`${e.name} will no longer use it. This can't be undone.`} confirmLabel="Delete" danger onCancel={() => setDeleting(null)}
          onConfirm={() => { const note = memories.find((m) => m.id === deleting); if (note) save(memory.remove(note), "Memory deleted"); setDeleting(null); }} />
      )}
    </section>
  );
}

// ---------- Tools ----------
const RULE_LABEL: Record<ApprovalRule, string> = { never: "Never ask", writes: "Ask before writing", always: "Always ask" };

function ToolsTab(props: { e: Employee; state: AppState; projectId: string }) {
  return isDemo(props.state.project.id) ? <DemoToolsTab {...props} /> : <GitHubToolsTab {...props} />;
}

function GitHubToolsTab({ e, projectId }: { e: Employee; projectId: string }) {
  const github = useGitHub();
  const slack = useSlack();
  const linear = useLinear();
  const gitlab = useGitLab();
  const facebook = useMeta("facebook");
  const instagram = useMeta("instagram");
  const notion = useNotion();
  return (
    <section>
      <div className="section-head">
        <div>
          <h2><LuPlug /> Tools {e.name} can use</h2>
          <p>{e.name} never changes anything alone: an admin or owner approves each GitHub issue.</p>
        </div>
        <div className="actions"><Link href={routes.tools(projectId)} className="btn btn-secondary btn-sm"><LuPlus /> Manage connection</Link></div>
      </div>
      {github.error && <p className="error-text" role="alert">{github.error}</p>}
      <div className="tool-grid">
        <WebAccess e={e} />
        {github.connection?.repo && <GitHubAccess employee={e} github={github} />}
        {slack.connection?.connected && slack.connection.channels.length > 0 && <SlackAccess employee={e} slack={slack} />}
        {linear.connection?.connected && linear.connection.teams.length > 0 && <LinearAccess employee={e} linear={linear} />}
        {gitlab.connection?.connected && gitlab.connection.projects.length > 0 && <GitLabAccess employee={e} gitlab={gitlab} />}
        {facebook.connection?.connected && <MetaAccess employee={e} meta={facebook} />}
        {instagram.connection?.connected && <MetaAccess employee={e} meta={instagram} />}
        {notion.connection?.connected && notion.connection.items.length > 0 && <NotionAccess employee={e} notion={notion} />}
        <GoogleAccessSummary employee={e} />
      </div>
      {github.connection && !github.connection.repo && <p className="small muted">GitHub is not connected. An admin connects it on the Tools page.</p>}
    </section>
  );
}

/** Reading public web pages: only the addresses people wrote in a task, comment, note or document. */
function WebAccess({ e }: { e: Employee }) {
  const [busy, setBusy] = useState(false);
  const on = !!e.webAccess;
  const change = async (value: boolean) => {
    setBusy(true);
    try {
      await team.update(e.id, { webAccess: value });
      toast(value ? `${e.name} may read web pages` : `${e.name} may no longer read web pages`);
    } catch (error) {
      toast((error as Error).message, "error");
    }
    setBusy(false);
  };
  return (
    <div className={clsx("tool-card", on && "on")} data-testid="web-access">
      <div className="row" style={{ gap: 14 }}>
        <div style={{ flex: 1 }}>
          <div className="tool-name">Web pages</div>
          <div className="small muted">{on ? `Reads public pages whose addresses your team wrote in a task, comment, note or document. Nothing else is opened and nothing is changed.` : "No access"}</div>
        </div>
        <Switch checked={on} disabled={busy || e.status === "fired"} label={`Web page access for ${e.name}`} onChange={(v) => void change(v)} />
      </div>
    </div>
  );
}

function DemoToolsTab({ e, state, projectId }: { e: Employee; state: AppState; projectId: string }) {
  const connected = state.integrations.filter((i) => i.status === "connected");
  const disabled = e.status === "fired";
  return (
    <section>
      <div className="section-head">
        <div>
          <h2><LuPlug /> Tools {e.name} can use</h2>
          <p>Only apps you connected appear here. Switch one on to let {e.name} work in it through MCP.</p>
        </div>
        <div className="actions"><Link href={routes.tools(projectId)} className="btn btn-secondary btn-sm"><LuPlus /> Connect more tools</Link></div>
      </div>
      {disabled && <p className="small muted">Tool access is revoked while {e.name} is fired.</p>}
      {connected.length === 0 ? (
        <div className="card"><EmptyState icon={<LuPlug />} title="No apps connected" body="Connect an app on the Tools page first." /></div>
      ) : (
        <div className="tool-grid">
          {connected.map((i) => {
            const g = state.grants.find((g) => g.employeeId === e.id && g.integrationId === i.id);
            const on = !!g?.enabled;
            return (
              <div key={i.id} className={clsx("tool-card", on && "on")} data-testid={`tool-${i.id}`}>
                <div className="row" style={{ gap: 14 }}>
                  <AppTile integration={i} />
                  <div style={{ flex: 1 }}>
                    <div className="tool-name">{i.name}</div>
                    <div className="small muted">{on ? "Allowed" : "No access"}</div>
                  </div>
                  <Switch checked={on} disabled={disabled} label={`${i.name} access for ${e.name}`} onChange={(v) => { actions.setGrant(e.id, i.id, v); toast(`${i.name} ${v ? "allowed" : "removed"} for ${e.name}`); }} />
                </div>
                {on && g && (
                  <div className="field">
                    <label htmlFor={`rule-${i.id}`} className="small">Approval</label>
                    <select id={`rule-${i.id}`} className="select" value={g.approval} onChange={(ev) => actions.setGrantApproval(e.id, i.id, ev.target.value as ApprovalRule)}>
                      {(Object.keys(RULE_LABEL) as ApprovalRule[]).map((r) => <option key={r} value={r}>{RULE_LABEL[r]}</option>)}
                    </select>
                    <span className="small faint">{i.tools.map((t) => `${t.name} (${t.effect})`).join(" · ")}</span>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ---------- Chat history ----------
function ChatsTab({ e, state }: { e: Employee; state: AppState }) {
  const convs = conversationsWith(state, e.id);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const active = convs.filter((c) => !c.archived);
  const archived = convs.filter((c) => c.archived);
  const row = (c: (typeof convs)[number]) => {
    const others = c.participantIds.filter((p) => p !== e.id).map((p) => byId(state, p)?.name).filter(Boolean);
    const first = c.messages.find((m) => m.sender === "user")?.content ?? c.messages[0]?.content ?? "No messages";
    const expanded = open === c.id;
    return (
      <div key={c.id} className="card" style={{ marginBottom: 12 }}>
        <button className="list-row" style={{ width: "100%", background: "none", border: 0, textAlign: "left" }} aria-expanded={expanded} onClick={() => setOpen(expanded ? null : c.id)}>
          <div style={{ width: 230, flexShrink: 0 }}>
            <div style={{ fontWeight: 700, color: "var(--text-strong)" }} suppressHydrationWarning>{formatDateTime(c.startedAt)}</div>
            <div className="small muted">
              {plural(c.messages.filter((m) => m.kind === "text").length, "message")}{c.ticketIds.length ? ` · ${plural(c.ticketIds.length, "ticket")}` : ""}{others.length ? ` · with ${others.join(", ")}` : ""}
            </div>
          </div>
          <span className="badge">{c.type}</span>
          <span className="muted" style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{first}</span>
          {expanded ? <LuChevronDown /> : <LuChevronRight />}
        </button>
        {expanded && (
          <div style={{ padding: "0 20px 18px" }}>
            {c.messages.map((m) => (
              <p key={m.id} style={{ margin: "8px 0" }} className={m.kind === "action" ? "small muted" : undefined}>
                <strong>{m.sender === "user" ? "You" : byId(state, m.sender)?.name ?? "System"}:</strong> {m.content}
              </p>
            ))}
            {!c.endedAt && !c.archived && <button className="btn btn-soft btn-sm" onClick={() => ui.openConversation(c.id)}>Continue conversation</button>}
          </div>
        )}
      </div>
    );
  };
  return (
    <section>
      <div className="section-head">
        <div>
          <h2><LuMessageSquare /> Conversations with {e.name}</h2>
          <p>Every call and chat is saved here. Archive to give {e.name} a fresh start; archived chats stay readable.</p>
        </div>
        <div className="actions"><button className="btn btn-secondary" disabled={!active.length} onClick={() => setConfirm(true)}><LuArchive /> Archive chat history</button></div>
      </div>
      {convs.length === 0 && <div className="card"><EmptyState icon={<LuMessageSquare />} title="No conversations yet" body={`Start a chat or call with ${e.name}.`} /></div>}
      {active.map(row)}
      {archived.length > 0 && (
        <details style={{ marginTop: 20 }}>
          <summary className="overline" style={{ cursor: "pointer", marginBottom: 12 }}>Archived ({archived.length})</summary>
          {archived.map(row)}
        </details>
      )}
      {confirm && (
        <ConfirmDialog title={`Archive ${e.name}'s chat history?`} body={`${e.name} starts fresh in the next conversation. Long-term memory is not affected.`} confirmLabel="Archive"
          onCancel={() => setConfirm(false)} onConfirm={() => { actions.archiveEmployeeChats(e.id); setConfirm(false); toast("Chat history archived"); }} />
      )}
    </section>
  );
}

// ---------- Computer ----------
function ComputerTab({ e, state }: { e: Employee; state: AppState }) {
  const c = e.computer;
  const task = state.tasks.find((t) => t.assigneeId === e.id && t.status === "in_progress");
  const statusText = { off: "Off", starting: "Starting…", running: "Running", stopping: "Stopping…" }[c.status];
  return (
    <section>
      <div className="section-head">
        <div>
          <h2><LuMonitor /> {e.name}&apos;s computer</h2>
          <p>A private Ubuntu desktop with a browser and a terminal. Turn on Relay to let {e.name} work on it without you.</p>
        </div>
        <div className="actions" style={{ alignItems: "center" }}>
          <span className="status"><span className={clsx("dot", c.status === "off" && "idle", c.status === "starting" && "waiting")} /> {statusText}</span>
          {c.status === "running" && (
            <label className="row small" style={{ gap: 8 }}>
              Relay <Switch checked={c.relay} label="Relay mode" onChange={(v) => actions.setRelay(e.id, v)} />
            </label>
          )}
          {c.status === "off" || c.status === "starting"
            ? <button className="btn btn-primary" disabled={c.status === "starting" || e.status !== "active"} onClick={() => actions.startComputer(e.id)}><LuPower /> Start computer</button>
            : <button className="btn btn-secondary" onClick={() => actions.stopComputer(e.id)}><LuPower /> Stop computer</button>}
        </div>
      </div>
      {e.status !== "active" && <p className="small muted">Resume {e.name} to start the computer.</p>}
      <div className={clsx("screen", c.status === "running" && "on")} data-testid="computer-screen">
        {c.status === "running" ? (
          <div className="desktop">
            <div className="window">
              <div className="window-bar"><i /><i /><i /><span style={{ marginLeft: 8 }}>Firefox — {task ? task.title : "New tab"}</span></div>
              <div className="window-body">
                <div style={{ height: 10, width: "60%", background: "#ddd9e8", borderRadius: 4, marginBottom: 10 }} />
                <div style={{ height: 8, width: "90%", background: "#e8e5f0", borderRadius: 4, marginBottom: 6 }} />
                <div style={{ height: 8, width: "80%", background: "#e8e5f0", borderRadius: 4, marginBottom: 6 }} />
                <div style={{ height: 8, width: "70%", background: "#e8e5f0", borderRadius: 4 }} />
              </div>
            </div>
            <div className="window term">
              <div className="window-bar"><i /><i /><i /><span style={{ marginLeft: 8 }}>Terminal</span></div>
              <div className="window-body">
                {c.log.slice(0, 6).map((l, i) => <div key={i}>$ {l.text}</div>)}
                {c.relay && <div>$ relay: waiting for work…</div>}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ textAlign: "center" }}>
            <LuMonitor size={40} />
            <p style={{ margin: "10px 0 0" }}>{c.status === "starting" ? `Starting ${e.name}'s computer…` : `${e.name}'s computer is off`}</p>
          </div>
        )}
      </div>
      <p className="small faint" style={{ marginTop: 10 }}>Demo: the desktop is simulated. In production it streams a sandboxed VM over noVNC.</p>
    </section>
  );
}

// ---------- Tasks ----------
function TasksTab({ e, state, projectId }: { e: Employee; state: AppState; projectId: string }) {
  const tasks = state.tasks.filter((t) => t.assigneeId === e.id).sort((a, b) => b.createdAt - a.createdAt);
  if (!tasks.length) return <div className="card"><EmptyState title="No tasks assigned" body={`Assign work to ${e.name} from the Kanban board.`} action={<Link className="btn btn-secondary" href={routes.kanban(projectId)}>Open Kanban</Link>} /></div>;
  return (
    <div className="card">
      {tasks.map((t) => (
        <Link key={t.id} href={`${routes.kanban(projectId)}?task=${t.id}`} className="list-row">
          <span className="small faint" style={{ width: 60 }}>{taskKey(state, t)}</span>
          <strong style={{ flex: 1, color: "var(--text-strong)" }}>{t.title}</strong>
          <span className="badge">{STATUS_LABEL[t.status]}</span>
          <span className="small muted" style={{ width: 90, textAlign: "right" }}><TimeAgo at={t.createdAt} /></span>
        </Link>
      ))}
    </div>
  );
}

// ---------- Settings ----------
function SettingsTab({ e, state }: { e: Employee; state: AppState }) {
  const [focus, setFocus] = useState(e.focus);
  const [budget, setBudget] = useState(String(e.monthlyBudgetCents / 100));
  const managers = state.employees.filter((x) => x.id !== e.id && x.kind === "teammate" && x.status === "active");
  const budgetValid = Number(budget) > 0;
  return (
    <div className="grid grid-2">
      <div className="card card-pad stack">
        <div className="card-title">Autonomy</div>
        {(Object.keys(AUTONOMY_LABEL) as Autonomy[]).map((a) => (
          <label key={a} className="row" style={{ alignItems: "flex-start", gap: 12, cursor: "pointer" }}>
            <input type="radio" name="autonomy" checked={e.autonomy === a} onChange={() => run(team.update(e.id, { autonomy: a }), "Autonomy updated")} style={{ marginTop: 4 }} />
            <span><strong>{AUTONOMY_LABEL[a]}</strong><br /><span className="small muted">{AUTONOMY_HELP[a]}</span></span>
          </label>
        ))}
      </div>
      <div className="card card-pad stack">
        <div className="card-title">Role & budget</div>
        <div className="field">
          <label htmlFor="focus">Current focus</label>
          <input id="focus" className="input" value={focus} onChange={(ev) => setFocus(ev.target.value)} />
        </div>
        {e.kind === "teammate" && (
          <div className="field">
            <label htmlFor="manager">Reports to</label>
            <select id="manager" className="select" value={e.managerId ?? ""} onChange={(ev) => run(team.update(e.id, { managerId: ev.target.value || undefined }))}>
              <option value="">Nobody (top of the org chart)</option>
              {managers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="budget">Monthly budget (USD)</label>
          <input id="budget" className="input" type="number" min={1} value={budget} onChange={(ev) => setBudget(ev.target.value)} />
          {!budgetValid && <span className="error-text">Enter a budget above 0.</span>}
          <span className="small muted">Spent this month: {money(e.spentCents)}</span>
        </div>
        <div className="row">
          <span style={{ flex: 1 }}>Can be called and chatted with</span>
          <Switch checked={e.callable} disabled={e.status === "fired"} label="Callable" onChange={(v) => run(team.update(e.id, { callable: v }))} />
        </div>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button className="btn btn-primary" disabled={!budgetValid} onClick={() => run(team.update(e.id, { focus: focus.trim(), monthlyBudgetCents: Math.round(Number(budget) * 100) }), "Settings saved")}>Save</button>
        </div>
      </div>
    </div>
  );
}

