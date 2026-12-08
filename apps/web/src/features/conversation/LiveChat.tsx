"use client";

// The chat panel of a real project. The demo project has ConversationPanel, with simulated replies.
import clsx from "clsx";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LuArchive, LuHistory, LuListPlus, LuSend, LuTrash2, LuX } from "react-icons/lu";
import { Avatar, ConfirmDialog, Markdown, Modal } from "@/components/ui";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { ui } from "@/lib/ui-store";
import { board, chat, type ArchivedChat, type ChatMessage } from "@/lib/workspace";
import { formatDateTime } from "@/lib/format";

export function LiveChat({ employeeId }: { employeeId: string }) {
  const state = useAppState();
  const employee = byId(state, employeeId);
  const [messages, setMessages] = useState<ChatMessage[]>();
  const [text, setText] = useState("");
  /** The message waiting for its answer. */
  const [pending, setPending] = useState("");
  /** The answer so far, while it is being written. */
  const [writing, setWriting] = useState("");
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
  /** Older conversations the person archived; undefined while closed. */
  const [archive, setArchive] = useState<ArchivedChat[]>();
  const [confirmDeleteArchive, setConfirmDeleteArchive] = useState(false);
  /** The message a task is being written from. */
  const [taskFrom, setTaskFrom] = useState<{ description: string; title?: string }>();
  const [createdId, setCreatedId] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let stale = false;
    chat.load(employeeId).then(
      (data) => { if (!stale) setMessages(data); },
      (e: Error) => { if (!stale) setError(e.message); },
    );
    return () => { stale = true; };
  }, [employeeId]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [messages?.length, pending, writing, createdId]);

  // The open project changed, so this employee is not in it.
  if (!employee) return null;
  const available = employee.status === "active";
  const created = state.tasks.find((t) => t.id === createdId);

  async function send() {
    const message = text.trim();
    if (!message || pending) return;
    setPending(message);
    setText("");
    setError("");
    try {
      const added = await chat.sendStreaming(employeeId, message, (piece) => setWriting((old) => old + piece));
      setMessages((old) => [...(old ?? []), ...added]);
    } catch (e) {
      // Nothing was saved, so the message goes back into the box.
      setText(message);
      setError((e as Error).message);
    } finally {
      setPending("");
      setWriting("");
    }
  }

  /** The conversation leaves the chat and is kept in the archive; the next message starts afresh. */
  async function archiveNow() {
    try {
      await chat.archive(employeeId);
      setMessages([]);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function openArchive() {
    try {
      setArchive(await chat.archived(employeeId));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function deleteArchive() {
    setConfirmDeleteArchive(false);
    try {
      await chat.deleteArchived(employeeId);
      setArchive([]);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function clear() {
    setConfirmClear(false);
    try {
      await chat.clear(employeeId);
      setMessages([]);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <aside className="panel" aria-label="Conversation">
      <div className="panel-head">
        <div className="row">
          <Avatar employee={employee} size={36} />
          <div style={{ minWidth: 0 }}>
            <div className="overline">{state.project.name} / Chat</div>
            <h2 style={{ margin: "2px 0 0", fontSize: 20, color: "var(--text-strong)" }}>Chat with {employee.name}</h2>
          </div>
          <div className="panel-controls" style={{ marginLeft: "auto" }}>
            <button className="icon-btn" aria-label="Archived chats" disabled={!!pending} onClick={() => void openArchive()}><LuHistory /></button>
            <button className="icon-btn" aria-label="Archive chat" disabled={!messages?.length || !!pending} onClick={() => void archiveNow()}><LuArchive /></button>
            <button className="icon-btn" aria-label="Clear chat" disabled={!messages?.length || !!pending} onClick={() => setConfirmClear(true)}><LuTrash2 /></button>
            <button className="icon-btn" aria-label="Close panel" onClick={ui.closeConversation}><LuX /></button>
          </div>
        </div>
      </div>

      <div className="transcript" data-testid="transcript">
        {!messages && !error && <p className="muted small" style={{ textAlign: "center" }}>Loading…</p>}
        {messages?.length === 0 && !pending && <p className="muted small" style={{ textAlign: "center" }}>Ask {employee.name} a question.</p>}
        {messages?.map((m) => (
          <div key={m.id} className={clsx("bubble", m.sender === "user" && "me")} style={{ overflowWrap: "anywhere" }}>
            <div className="who">{m.sender === "user" ? "You" : employee.name}</div>
            {m.sender === "user" ? <div style={{ whiteSpace: "pre-wrap" }}>{m.content}</div> : <Markdown source={m.content} />}
            <button type="button" className="link-btn small" style={{ marginTop: 6 }} onClick={() => setTaskFrom({ description: m.content })}><LuListPlus /> Create task</button>
            {m.suggestion && (
              <div className="card" style={{ marginTop: 8, padding: 10 }} data-testid="task-suggestion">
                <div className="small muted">{employee.name} suggests a task. Nothing is created until you do it.</div>
                <strong>{m.suggestion.title}</strong>
                {m.suggestion.description && <div className="small" style={{ whiteSpace: "pre-wrap" }}>{m.suggestion.description}</div>}
                <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 6 }} onClick={() => setTaskFrom({ title: m.suggestion!.title, description: m.suggestion!.description })}><LuListPlus /> Review and create</button>
              </div>
            )}
          </div>
        ))}
        {pending && (
          <>
            <div className="bubble me" style={{ overflowWrap: "anywhere" }}><div className="who">You</div><div style={{ whiteSpace: "pre-wrap" }}>{pending}</div></div>
            {writing && <div className="bubble" style={{ overflowWrap: "anywhere" }} data-testid="streaming-answer"><div className="who">{employee.name}</div><Markdown source={writing} /></div>}
            <p className="muted small" role="status">{employee.name} is writing…</p>
          </>
        )}
        {created && (
          <span className="action-chip" role="status">
            Task created: <Link className="link-btn" href={`${routes.kanban(state.project.id)}?task=${created.id}`}>{taskKey(state, created)}</Link>
          </span>
        )}
        {error && <p role="alert" className="small" style={{ color: "var(--danger)" }}>{error}</p>}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input className="input" aria-label="Message" placeholder={available ? `Message ${employee.name}` : `${employee.name} is not active`} maxLength={4000} disabled={!available} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary btn-sm" aria-label="Send" disabled={!available || !text.trim() || !!pending}><LuSend /></button>
      </form>
      <p className="demo-note">Written by AI. Only you can see this chat. It changes nothing: create a task for work to be done.</p>

      {taskFrom !== undefined && (
        <TaskFromChat message={taskFrom.description} suggestedTitle={taskFrom.title} employeeId={available ? employeeId : ""} onClose={() => setTaskFrom(undefined)}
          onCreated={(id) => { setCreatedId(id); setTaskFrom(undefined); }} />
      )}
      {archive && (
        <Modal title={`Archived chats with ${employee.name}`} wide onClose={() => setArchive(undefined)}
          footer={archive.length ? <button className="btn btn-danger" onClick={() => setConfirmDeleteArchive(true)}>Delete archived chats</button> : undefined}>
          {archive.length === 0 ? <p className="muted" style={{ margin: 0 }}>No archived chats. Press the archive button in the chat to keep a conversation and start a new one.</p> : (
            <div className="stack">
              {archive.map((a) => (
                <section key={a.archivedAt} aria-label={`Archived ${formatDateTime(Date.parse(a.archivedAt))}`}>
                  <div className="overline">Archived {formatDateTime(Date.parse(a.archivedAt))}</div>
                  {a.messages.map((m) => (
                    <div key={m.id} className={clsx("bubble", m.sender === "user" && "me")} style={{ overflowWrap: "anywhere" }}>
                      <div className="who">{m.sender === "user" ? "You" : employee.name}</div>
                      {m.sender === "user" ? <div style={{ whiteSpace: "pre-wrap" }}>{m.content}</div> : <Markdown source={m.content} />}
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
        </Modal>
      )}
      {confirmDeleteArchive && (
        <ConfirmDialog title="Delete archived chats" body={`Your archived chats with ${employee.name} are deleted. This cannot be undone.`} confirmLabel="Delete" danger
          onCancel={() => setConfirmDeleteArchive(false)} onConfirm={() => void deleteArchive()} />
      )}
      {confirmClear && (
        <ConfirmDialog title="Clear chat" body={`Your messages with ${employee.name} are deleted. This cannot be undone.`} confirmLabel="Clear" danger
          onCancel={() => setConfirmClear(false)} onConfirm={() => void clear()} />
      )}
    </aside>
  );
}

/** A first title: the first line of the message without Markdown marks. */
const titleFrom = (message: string) => (message.split("\n").map((line) => line.replace(/^\s*(?:(?:[#>*-]+|\d+\.)\s+)*/, "").replace(/[*`]/g, "").trim()).find(Boolean) ?? "").slice(0, 120);

/** The task is only written down; work starts when someone starts it. */
function TaskFromChat({ message, suggestedTitle, employeeId, onClose, onCreated }: { message: string; suggestedTitle?: string; employeeId: string; onClose: () => void; onCreated: (id: string) => void }) {
  const state = useAppState();
  const [title, setTitle] = useState(() => suggestedTitle ?? titleFrom(message));
  const [description, setDescription] = useState(message);
  const [assigneeId, setAssigneeId] = useState(employeeId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function create() {
    setSaving(true);
    setError("");
    try {
      onCreated(await board.create({ title, description, assigneeId: assigneeId || undefined, priority: "medium" }));
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  }

  return (
    <Modal title="Create a task" onClose={onClose}
      footer={<>
        <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={!title.trim() || saving} onClick={() => void create()}>Create task</button>
      </>}>
      <div className="stack">
        <div className="field">
          <label htmlFor="chat-task-title">Title</label>
          <input id="chat-task-title" className="input" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="chat-task-description">Description</label>
          <textarea id="chat-task-description" className="input" style={{ minHeight: 140, resize: "vertical" }} value={description} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="chat-task-assignee">Assignee</label>
          <select id="chat-task-assignee" className="select" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
            {state.employees.filter((e) => e.status === "active").map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            <option value="">Unassigned</option>
          </select>
        </div>
        {error && <p role="alert" style={{ color: "var(--danger)", margin: 0 }}>{error}</p>}
      </div>
    </Modal>
  );
}
