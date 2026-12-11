"use client";

import clsx from "clsx";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { LuChevronLeft, LuChevronRight, LuX } from "react-icons/lu";
import { PageHeader, toast, useMounted } from "@/components/ui";
import { teamCalendar, type CalendarData, type GoogleEvents } from "@/lib/inbox-calendar";
import { ApiError } from "@/lib/api";
import { isDemo } from "@/lib/workspace";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** A day as YYYY-MM-DD in the viewer's own calendar. */
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function CalendarPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const mounted = useMounted();
  const [offset, setOffset] = useState(0);
  const today = new Date();
  const month = new Date(today.getFullYear(), today.getMonth() + offset, 1);
  const start = new Date(month);
  start.setDate(1 - ((month.getDay() + 6) % 7)); // back to Monday
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const due = state.tasks.filter((t) => t.dueAt && t.status !== "done");
  const real = !isDemo(projectId);
  const [data, setData] = useState<CalendarData>();
  const [title, setTitle] = useState("");
  const [day, setDay] = useState("");
  const [toGoogle, setToGoogle] = useState(false);
  const [inGoogle, setInGoogle] = useState<GoogleEvents>();
  const [from, to] = [isoDay(days[0]), isoDay(days[41])];
  const load = useCallback(() => {
    if (real) teamCalendar.load(from, to).then(setData, (e: Error) => toast(e.message, "error"));
  }, [real, from, to]);
  useEffect(load, [load, projectId]);
  // The events that are only in Google Calendar, read separately so that a slow or failing Google never holds the page back.
  const readGoogle = !!data?.google?.connected && !!data.google.canSee;
  useEffect(() => {
    if (!real || !readGoogle) { setInGoogle(undefined); return; }
    let current = true;
    teamCalendar.loadGoogle(from, to).then((g) => { if (current) setInGoogle(g); }, () => { if (current) setInGoogle({ connected: true, events: [], error: "Google Calendar could not be read" }); });
    return () => { current = false; };
  }, [real, readGoogle, from, to, projectId]);
  const change = async (work: () => Promise<unknown>, done: string) => {
    try {
      await work();
      toast(done);
      load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  // Google may refuse (or be unreachable) while the event is also in Google Calendar: then the person may delete it here only.
  const removeEvent = async (id: string) => {
    try {
      const answer = await teamCalendar.remove(id).catch(async (e: unknown) => {
        if (!(e instanceof ApiError) || e.code !== "google_error") throw e;
        if (!window.confirm(`${e.message}\n\nDelete it here only? It will stay in Google Calendar.`)) return "declined" as const;
        return teamCalendar.remove(id, true);
      });
      // An empty answer (204, which the API helper gives as null) means it is gone; only "declined" leaves it be.
      if (answer === "declined") return;
      toast(answer?.notice ?? "Event deleted", answer?.notice ? "error" : undefined);
      load();
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Team calendar`} title="Team calendar" subtitle="Due dates, events and scheduled work for the whole team."
        actions={
          <div className="row">
            <button className="btn btn-secondary btn-sm" aria-label="Previous month" onClick={() => setOffset(offset - 1)}><LuChevronLeft /></button>
            <strong style={{ minWidth: 150, textAlign: "center" }} suppressHydrationWarning>{month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</strong>
            <button className="btn btn-secondary btn-sm" aria-label="Next month" onClick={() => setOffset(offset + 1)}><LuChevronRight /></button>
            {offset !== 0 && <button className="btn btn-ghost btn-sm" onClick={() => setOffset(0)}>Today</button>}
          </div>
        } />
      {real && (
        <form className="row" aria-label="New event" style={{ marginBottom: 14, flexWrap: "wrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            void change(async () => {
              const made = await teamCalendar.add(title.trim(), day, toGoogle);
              setTitle("");
              // The event is kept here even when Google says no, so say so instead of calling it done.
              if (made.googleError) throw new Error(`Added here, but not to Google Calendar: ${made.googleError}`);
            }, toGoogle ? "Event added, and made in Google Calendar" : "Event added");
          }}>
          <input className="input" style={{ flex: "1 1 220px", maxWidth: 360 }} aria-label="Event title" placeholder="Release, meeting, holiday…" maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} />
          <input className="input" type="date" style={{ width: "auto" }} aria-label="Event day" value={day} onChange={(e) => setDay(e.target.value)} />
          {data?.google?.connected && data.google.canUse && (
            <label className="row small" style={{ gap: 6 }}>
              <input type="checkbox" checked={toGoogle} onChange={(e) => setToGoogle(e.target.checked)} />
              Also add to Google Calendar (an all-day event, nobody is invited)
            </label>
          )}
          <button className="btn btn-secondary" type="submit" disabled={!title.trim() || !day}>Add event</button>
        </form>
      )}
      {inGoogle?.error && <p className="small muted" role="status" style={{ marginBottom: 10 }}>Google Calendar could not be read, so its events are not shown: {inGoogle.error}</p>}
      {inGoogle?.more && <p className="small muted" role="status" style={{ marginBottom: 10 }}>Google Calendar has more events in this month than can be shown here.</p>}
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="calendar" role="grid" aria-label="Month view">
          {WEEKDAYS.map((d) => <div key={d} className="cal-head" role="columnheader">{d}</div>)}
          {mounted && days.map((d) => {
            const events = due.filter((t) => sameDay(new Date(t.dueAt!), d));
            // The demo shows a made-up sprint rhythm.
            const sprintEnd = !real && d.getDay() === 5 && d.getDate() % 14 < 7;
            const planned = data?.events.filter((e) => e.day === isoDay(d)) ?? [];
            const elsewhere = inGoogle?.events.filter((e) => e.day === isoDay(d)) ?? [];
            const coming = data?.scheduled.filter((s) => sameDay(new Date(s.at), d)) ?? [];
            return (
              <div key={d.toISOString()} role="gridcell" className={clsx("cal-cell", d.getMonth() !== month.getMonth() && "other", sameDay(d, today) && "today")}>
                <span className="cal-day">{d.getDate()}</span>
                {sprintEnd && <span className="cal-event sprint">Sprint review</span>}
                {planned.map((e) => (
                  <span key={e.id} className="cal-event sprint row" title={e.title} style={{ gap: 4 }}>
                    <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis" }}>{e.title}</span>
                    {e.synced && <span className="cal-google-badge" title="Also in Google Calendar" aria-label="Also in Google Calendar">G</span>}
                    <button type="button" className="cal-remove" aria-label={`Delete event ${e.title}`} onClick={() => void removeEvent(e.id)}><LuX aria-hidden /></button>
                  </span>
                ))}
                {elsewhere.map((g) => (
                  // Written in Google Calendar, often by others: shown as plain text, never followed. Edit it there.
                  <span key={g.id} className="cal-event google" title={`In Google Calendar: ${g.title}`}>{g.title}</span>
                ))}
                {coming.map((s) => (
                  <Link key={`${s.ruleId}-${s.at}`} className="cal-event scheduled" href={routes.recurring(projectId)} title={`Recurring: ${s.title}`}>
                    ↻ {s.title}
                  </Link>
                ))}
                {events.map((t) => (
                  <Link key={t.id} className="cal-event" href={`${routes.kanban(projectId)}?task=${t.id}`} title={t.title}>
                    {taskKey(state, t)} · {byId(state, t.assigneeId)?.name ?? "Unassigned"}
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </>
  );
}
