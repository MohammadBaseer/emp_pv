"use client";

import clsx from "clsx";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuImagePlus, LuMic, LuMicOff, LuMonitorUp, LuPhoneOff, LuSend, LuTicket, LuUserPlus, LuX } from "react-icons/lu";
import { Avatar, Modal, toast } from "@/components/ui";
import { byId } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";
import { ui } from "@/lib/ui-store";

function useElapsed(start: number, end?: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (end) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [end]);
  const secs = Math.max(0, Math.floor(((end ?? now) - start) / 1000));
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
}

export function ConversationPanel({ conversationId }: { conversationId: string; projectId?: string }) {
  const state = useAppState();
  const conv = state.conversations.find((c) => c.id === conversationId);
  const [text, setText] = useState("");
  const [muted, setMuted] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const elapsed = useElapsed(conv?.startedAt ?? Date.now(), conv?.endedAt);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [conv?.messages.length]);

  const participants = useMemo(() => (conv ? conv.participantIds.map((id) => byId(state, id)).filter((e) => !!e) : []), [conv, state]);
  const addable = state.employees.filter((e) => e.status === "active" && e.callable && !conv?.participantIds.includes(e.id));

  if (!conv) return null;
  const ended = !!conv.endedAt;
  const isCall = conv.type === "call";
  const title = participants.length > 1 ? "Team conversation" : `${isCall ? "Call" : "Chat"} with ${participants[0]?.name ?? "teammate"}`;
  const lastUserText = [...conv.messages].reverse().find((m) => m.sender === "user")?.content ?? "";

  const send = () => {
    if (!text.trim() || ended) return;
    actions.sendMessage(conv.id, text);
    setText("");
  };

  return (
    <aside className="panel" aria-label="Conversation">
      <div className="panel-head">
        <div className="row" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="overline">{state.project.name} / Conversation</div>
            <h2 style={{ margin: "4px 0 0", fontSize: 22, color: "var(--text-strong)" }}>{title}</h2>
          </div>
          <div className="panel-controls" style={{ marginLeft: "auto" }}>
            {isCall && !ended && (
              <>
                <button className={clsx("icon-btn", muted && "active")} onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} aria-pressed={muted}>
                  {muted ? <LuMicOff /> : <LuMic />}
                </button>
                <button className={clsx("icon-btn", sharing && "active")} aria-pressed={sharing} aria-label="Share screen" onClick={() => { setSharing((s) => !s); toast(sharing ? "Stopped sharing" : "Screen sharing is simulated in demo mode"); }}>
                  <LuMonitorUp />
                </button>
              </>
            )}
            <button className="icon-btn" aria-label="Create ticket" onClick={() => setTicketOpen(true)} disabled={!participants.length}>
              <LuTicket />
            </button>
            {!ended && (
              <button className="icon-btn danger" aria-label={isCall ? "Hang up" : "End conversation"} onClick={() => actions.endConversation(conv.id)}>
                <LuPhoneOff />
              </button>
            )}
            <button className="icon-btn" aria-label="Close panel" onClick={ui.closeConversation}>
              <LuX />
            </button>
          </div>
        </div>
      </div>

      <div className="participants">
        {participants.map((p) => (
          <span className="participant" key={p.id}>
            <Avatar employee={p} size={30} /> {p.name}
          </span>
        ))}
        {!ended && addable.length > 0 && (
          <button className="btn btn-ghost btn-sm" onClick={() => setAddOpen(true)}>
            <LuUserPlus /> Add
          </button>
        )}
        <span className="status" style={{ marginLeft: "auto" }}>
          <span className={clsx("dot", ended && "idle")} />
          {ended ? "Ended" : isCall ? (muted ? "Muted" : "Listening") : "Active"} · {elapsed}
        </span>
      </div>

      <div className="transcript" data-testid="transcript">
        {conv.messages.length === 0 && <p className="muted small" style={{ textAlign: "center" }}>Say hello — your teammate is ready.</p>}
        {conv.messages.map((m) => {
          if (m.kind === "action") return <span key={m.id} className="action-chip">{m.content}</span>;
          const me = m.sender === "user";
          const who = me ? "You" : byId(state, m.sender)?.name ?? "System";
          return (
            <div key={m.id} className={clsx("bubble", me && "me")}>
              <div className="who">{who}</div>
              <div>{m.content}</div>
            </div>
          );
        })}
        {ended && (
          <div className="card card-pad" data-testid="call-summary">
            <div className="card-title">Conversation summary</div>
            <p className="muted small" style={{ margin: "4px 0 0" }}>
              {conv.messages.filter((m) => m.kind === "text").length} messages · {conv.ticketIds.length} tickets created · with {participants.map((p) => p.name).join(", ")}
            </p>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {!ended && (
        <>
          <form className="composer" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <button type="button" className="btn btn-ghost btn-sm" aria-label="Attach screenshot" onClick={() => fileRef.current?.click()}>
              <LuImagePlus />
            </button>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) actions.sendMessage(conv.id, `📎 Shared screenshot: ${f.name}`);
              e.target.value = "";
            }} />
            <input className="input" aria-label="Message" placeholder="Message or paste a screenshot" value={text} onChange={(e) => setText(e.target.value)} />
            <button type="submit" className="btn btn-primary btn-sm" aria-label="Send" disabled={!text.trim()}>
              <LuSend />
            </button>
          </form>
          <p className="demo-note">Demo mode: replies are simulated{isCall ? " and no audio is captured" : ""}. Live agents connect through the API.</p>
        </>
      )}

      {ticketOpen && (
        <TicketDialog
          defaultTitle={lastUserText}
          participants={participants.map((p) => ({ id: p.id, name: p.name }))}
          onClose={() => setTicketOpen(false)}
          onCreate={(title, assigneeId) => {
            actions.createTicketFromConversation(conv.id, title, assigneeId);
            setTicketOpen(false);
            toast("Ticket created");
          }}
        />
      )}
      {addOpen && (
        <Modal title="Add someone to the conversation" onClose={() => setAddOpen(false)}>
          <div className="stack">
            {addable.map((e) => (
              <button key={e.id} className="subagent-card" onClick={() => { actions.addParticipant(conv.id, e.id); setAddOpen(false); }}>
                <Avatar employee={e} size={32} />
                <span><span className="sa-name">{e.name}</span><br /><span className="small muted">{e.title}</span></span>
              </button>
            ))}
          </div>
        </Modal>
      )}
    </aside>
  );
}

function TicketDialog({ defaultTitle, participants, onClose, onCreate }: { defaultTitle: string; participants: { id: string; name: string }[]; onClose: () => void; onCreate: (title: string, assigneeId?: string) => void }) {
  const [title, setTitle] = useState(defaultTitle.replace(/[?.!]+$/, "").slice(0, 120));
  const [assignee, setAssignee] = useState(participants[participants.length - 1]?.id ?? "");
  return (
    <Modal
      title="Create a ticket from this conversation"
      onClose={onClose}
      footer={<><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!title.trim()} onClick={() => onCreate(title.trim(), assignee || undefined)}>Create ticket</button></>}
    >
      <div className="stack">
        <div className="field">
          <label htmlFor="ticket-title">Title</label>
          <input id="ticket-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="ticket-assignee">Assignee</label>
          <select id="ticket-assignee" className="select" value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            {participants.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="">Unassigned</option>
          </select>
        </div>
      </div>
    </Modal>
  );
}
