"use client";

import Link from "next/link";
import { useState } from "react";
import { LuBot } from "react-icons/lu";
import { routes } from "@/lib/routes";
import { Modal } from "@/components/ui";
import type { EventInput, EventKind } from "@/lib/inbox-calendar";
import { KINDS, hhmm, type Item } from "./model";

/** Creates an event, or shows and changes one that is already there. */
export function EventModal({ event, projectId, day, kind, google, onSave, onDelete, onClose }: {
  /** The event being changed; none when a new one is made. */
  event?: Item;
  projectId: string;
  day: string;
  kind: EventKind;
  /** Google Calendar is connected and the person may use it; `on` is for an event that is in Google already. */
  google?: { canUse: boolean };
  onSave: (input: EventInput) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}) {
  const timed = !!event?.start;
  const [title, setTitle] = useState(event?.title ?? "");
  const [date, setDate] = useState(event?.day ?? day);
  const [allDay, setAllDay] = useState(event ? !timed : true);
  const [from, setFrom] = useState(event?.start ? hhmm(event.start) : "09:00");
  const [until, setUntil] = useState(event?.end ? hhmm(event.end) : "10:00");
  const [type, setType] = useState<EventKind>(event?.kind ?? kind);
  const [where, setWhere] = useState(event?.location ?? "");
  const [notes, setNotes] = useState(event?.description ?? "");
  const [toGoogle, setToGoogle] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A member cannot change what is in Google Calendar: the details are shown, not editable.
  const locked = !!event?.synced && !google?.canUse;
  const inGoogle = !!event?.synced;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    let start: string | null = null;
    let end: string | null = null;
    if (!allDay) {
      const s = new Date(`${date}T${from}`);
      let f = new Date(`${date}T${until}`);
      // An end earlier than the start means it ends the next day (a night shift).
      if (f <= s) f = new Date(f.getTime() + 86_400_000);
      start = s.toISOString();
      end = f.toISOString();
    }
    setBusy(true);
    setError("");
    try {
      await onSave({ title: title.trim(), day: date, kind: type, start, end, description: notes.trim(), location: where.trim(), ...(toGoogle ? { google: true } : {}) });
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Modal title={event ? (locked ? "Event" : "Edit event") : "New event"} onClose={onClose}>
      <form onSubmit={submit} className="stack" aria-label={event ? "Edit event" : "New event"} style={{ gap: 12 }}>
        <div className="field">
          <label htmlFor="ev-title">Event title</label>
          <input id="ev-title" className="input" required maxLength={200} disabled={locked} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Release, meeting, holiday…" />
        </div>
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          <div className="field" style={{ flex: "1 1 150px" }}>
            <label htmlFor="ev-day">Event day</label>
            <input id="ev-day" className="input" type="date" required disabled={locked} value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="field" style={{ flex: "1 1 150px" }}>
            <label htmlFor="ev-kind">Category</label>
            <select id="ev-kind" className="select" disabled={locked} value={type} onChange={(e) => setType(e.target.value as EventKind)}>
              {KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
            </select>
          </div>
        </div>
        <label className="row small" style={{ gap: 6 }}>
          <input type="checkbox" disabled={locked} checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day
        </label>
        {!allDay && (
          <div className="row" style={{ gap: 12 }}>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="ev-from">Starts</label>
              <input id="ev-from" className="input" type="time" required disabled={locked} value={from} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div className="field" style={{ flex: 1 }}>
              <label htmlFor="ev-until">Ends</label>
              <input id="ev-until" className="input" type="time" required disabled={locked} value={until} onChange={(e) => setUntil(e.target.value)} />
            </div>
          </div>
        )}
        <div className="field">
          <label htmlFor="ev-where">Place</label>
          <input id="ev-where" className="input" maxLength={300} disabled={locked} value={where} onChange={(e) => setWhere(e.target.value)} placeholder="Room, address or link" />
        </div>
        <div className="field">
          <label htmlFor="ev-notes">Notes</label>
          <textarea id="ev-notes" className="textarea" rows={3} maxLength={2000} disabled={locked} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        {event?.createdBy && (
          <p className="small muted tc-by" data-testid="event-added-by">
            {event.createdBy.type === "employee" ? <span className="badge primary"><LuBot aria-hidden /> AI employee</span> : null}{" "}
            Added by <strong>{event.createdBy.name ?? "an AI employee that is no longer here"}</strong>
            {event.createdBy.type === "employee" && " and approved by a person"}
            {event.task?.title && <> while working on <Link href={`${routes.kanban(projectId)}?task=${event.task.id}`}>{event.task.title}</Link></>}
          </p>
        )}
        {google && !inGoogle && (
          <label className="row small" style={{ gap: 6 }}>
            <input type="checkbox" checked={toGoogle} onChange={(e) => setToGoogle(e.target.checked)} />
            Also add to Google Calendar (nobody is invited)
          </label>
        )}
        {inGoogle && <p className="small muted">{locked ? "This event is in Google Calendar. Only an admin or owner can change it." : "This event is in Google Calendar: changes are sent there too."}</p>}
        {error && <p className="small" role="alert" style={{ color: "var(--danger)" }}>{error}</p>}
        <div className="modal-actions" style={{ marginTop: 6 }}>
          {event && onDelete && !locked && (
            <button type="button" className="btn btn-ghost" style={{ marginRight: "auto", color: "var(--danger)" }} disabled={busy} onClick={() => { setBusy(true); void onDelete().finally(() => setBusy(false)); }}>Delete event</button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>{locked ? "Close" : "Cancel"}</button>
          {!locked && <button type="submit" className="btn btn-primary" disabled={busy || !title.trim() || !date}>{event ? "Save changes" : "Add event"}</button>}
        </div>
      </form>
    </Modal>
  );
}


