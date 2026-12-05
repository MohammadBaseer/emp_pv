"use client";

// The chat panel of a real project. The demo project has ConversationPanel, with simulated replies.
import clsx from "clsx";
import { useEffect, useRef, useState } from "react";
import { LuSend, LuTrash2, LuX } from "react-icons/lu";
import { Avatar, ConfirmDialog, Markdown } from "@/components/ui";
import { byId } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { ui } from "@/lib/ui-store";
import { chat, type ChatMessage } from "@/lib/workspace";

export function LiveChat({ employeeId }: { employeeId: string }) {
  const state = useAppState();
  const employee = byId(state, employeeId);
  const [messages, setMessages] = useState<ChatMessage[]>();
  const [text, setText] = useState("");
  /** The message waiting for its answer. */
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [confirmClear, setConfirmClear] = useState(false);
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
  }, [messages?.length, pending]);

  // The open project changed, so this employee is not in it.
  if (!employee) return null;
  const available = employee.status === "active";

  async function send() {
    const message = text.trim();
    if (!message || pending) return;
    setPending(message);
    setText("");
    setError("");
    try {
      const added = await chat.send(employeeId, message);
      setMessages((old) => [...(old ?? []), ...added]);
    } catch (e) {
      // Nothing was saved, so the message goes back into the box.
      setText(message);
      setError((e as Error).message);
    } finally {
      setPending("");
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
          </div>
        ))}
        {pending && (
          <>
            <div className="bubble me" style={{ overflowWrap: "anywhere" }}><div className="who">You</div><div style={{ whiteSpace: "pre-wrap" }}>{pending}</div></div>
            <p className="muted small" role="status">{employee.name} is writing…</p>
          </>
        )}
        {error && <p role="alert" className="small" style={{ color: "var(--danger)" }}>{error}</p>}
        <div ref={endRef} />
      </div>

      <form className="composer" onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <input className="input" aria-label="Message" placeholder={available ? `Message ${employee.name}` : `${employee.name} is not active`} maxLength={4000} disabled={!available} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn btn-primary btn-sm" aria-label="Send" disabled={!available || !text.trim() || !!pending}><LuSend /></button>
      </form>
      <p className="demo-note">Written by AI. Only you can see this chat. It changes nothing: create a task for work to be done.</p>

      {confirmClear && (
        <ConfirmDialog title="Clear chat" body={`Your messages with ${employee.name} are deleted. This cannot be undone.`} confirmLabel="Clear" danger
          onCancel={() => setConfirmClear(false)} onConfirm={() => void clear()} />
      )}
    </aside>
  );
}
