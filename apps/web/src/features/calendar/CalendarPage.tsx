"use client";

import clsx from "clsx";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  LuBell, LuBot, LuCalendarDays, LuCheck, LuChevronDown, LuChevronLeft, LuChevronRight, LuFlag, LuLock, LuPhone, LuPlus, LuRefreshCw, LuRepeat,
  LuSearch, LuSquareCheck, LuUsers,
} from "react-icons/lu";
import { Avatar, PageHeader, toast, useMounted } from "@/components/ui";
import { api, ApiError } from "@/lib/api";
import { teamCalendar, type CalendarData, type EventInput, type EventKind, type GoogleEvents } from "@/lib/inbox-calendar";
import { isDemo, currentProject } from "@/lib/workspace";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { EventModal } from "./EventModal";
import { KINDS, MAIN_KINDS, addDays, ago, byTime, clock, isoDay, lanes, mondayOf, parseDay, rangeFor, sameDay, type Item, type View } from "./model";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const VIEWS: { view: View; label: string }[] = [{ view: "month", label: "Month" }, { view: "week", label: "Week" }, { view: "day", label: "Day" }, { view: "agenda", label: "Agenda" }];
const HOUR = 48;
const KIND_ICON: Record<EventKind, ReactNode> = {
  meeting: <LuUsers aria-hidden />, event: <LuCalendarDays aria-hidden />, call: <LuPhone aria-hidden />,
  task: <LuSquareCheck aria-hidden />, deadline: <LuFlag aria-hidden />, reminder: <LuBell aria-hidden />,
};
const PALETTE = ["#7C5CFA", "#E0739B", "#3BA4A0", "#E8A33D", "#5B8DEF", "#9B6BDF"];

interface Member { userId: string; name: string; role: string }

const monthTitle = (d: Date) => d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
const dayTitle = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const shortDate = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** One item on the calendar: a button that opens it when it is a team event, a link when it leads to a task, otherwise plain text. */
function Chip({ item, compact, onOpen }: { item: Item; compact?: boolean; onOpen: (item: Item) => void }) {
  const label = (
    <>
      <span className="tc-icon">{item.isPrivate ? <LuLock aria-hidden /> : item.source === "recurring" ? <LuRepeat aria-hidden /> : KIND_ICON[item.kind]}</span>
      <span className="tc-chip-body">
        <span className="tc-chip-text">{item.title}</span>
        {/* When it is, below the title in smaller text. */}
        {!compact && (item.start || item.source === "team") && <span className="tc-chip-sub">{item.start ? `${clock(item.start)}${item.end ? ` – ${clock(item.end)}` : ""}` : "All day"}</span>}
      </span>
      {item.createdBy?.type === "employee" && <LuBot className="tc-ai" aria-label={`Added by ${item.createdBy.name ?? "an AI employee"}`} />}
      {item.synced && <span className="cal-google-badge" title="Also in Google Calendar" aria-label="Also in Google Calendar">G</span>}
    </>
  );
  const cls = clsx("tc-chip", `k-${item.kind}`, item.source === "google" && "google");
  if (item.eventId) return <button type="button" className={cls} title={item.title} onClick={() => onOpen(item)}>{label}</button>;
  if (item.href) return <Link className={cls} href={item.href} title={item.source === "recurring" ? `Recurring: ${item.title}` : item.title}>{label}</Link>;
  // Written in Google Calendar, often by others: shown as plain text, never followed. Edit it there.
  return <span className={cls} title={item.source === "google" ? `In Google Calendar: ${item.title}` : item.title}>{label}</span>;
}

/** The hours of the week and day views. */
function TimeGrid({ dates, items, today, label, onOpen, onPick }: {
  dates: Date[]; items: (d: Date) => Item[]; today: Date; label: string; onOpen: (item: Item) => void; onPick: (d: Date) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = HOUR * 7; }, []);
  const cols = `52px repeat(${dates.length}, minmax(0, 1fr))`;
  return (
    <div className="tc-grid" role="grid" aria-label={label}>
      <div className="tc-gridhead" style={{ gridTemplateColumns: cols }}>
        <span />
        {dates.map((d) => (
          <button key={d.toISOString()} type="button" className={clsx("tc-colhead", sameDay(d, today) && "today")} onClick={() => onPick(d)} aria-label={`Open ${dayTitle(d)}`}>
            <span>{d.toLocaleDateString("en-GB", { weekday: "short" })}</span><strong>{d.getDate()}</strong>
          </button>
        ))}
      </div>
      <div className="tc-allday" style={{ gridTemplateColumns: cols }}>
        <span className="tc-gutter small muted">All day</span>
        {dates.map((d) => <div key={d.toISOString()} className="tc-allday-cell">{items(d).filter((i) => !i.start).map((i) => <Chip key={i.key} item={i} compact onOpen={onOpen} />)}</div>)}
      </div>
      <div className="tc-scroll" ref={scroller}>
        <div className="tc-hours" style={{ gridTemplateColumns: cols, height: HOUR * 24 }}>
          <div className="tc-gutter">{Array.from({ length: 24 }, (_, h) => <span key={h} style={{ top: h * HOUR }}>{h ? `${String(h).padStart(2, "0")}:00` : ""}</span>)}</div>
          {dates.map((d) => {
            const dayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
            const dayEnd = dayStart + 86_400_000;
            const timed = items(d).filter((i) => i.start && i.end);
            const place = lanes(timed);
            return (
              <div key={d.toISOString()} className={clsx("tc-daycol", sameDay(d, today) && "today")}>
                {sameDay(d, today) && <span className="tc-now" style={{ top: ((today.getTime() - dayStart) / 3_600_000) * HOUR }} />}
                {timed.map((i) => {
                  const s = Math.max(i.start!.getTime(), dayStart);
                  const e = Math.min(i.end!.getTime(), dayEnd);
                  const { lane, of } = place.get(i.key) ?? { lane: 0, of: 1 };
                  return (
                    <div key={i.key} className="tc-slot" style={{ top: ((s - dayStart) / 3_600_000) * HOUR, height: Math.max(22, ((e - s) / 3_600_000) * HOUR - 2), left: `${(lane / of) * 100}%`, width: `calc(${100 / of}% - 3px)` }}>
                      <Chip item={i} onOpen={onOpen} />
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function CalendarPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const mounted = useMounted();
  const real = !isDemo(projectId);
  const [view, setView] = useState<View>("month");
  const [anchor, setAnchor] = useState(() => new Date());
  const [mini, setMini] = useState(() => new Date(anchor.getFullYear(), anchor.getMonth(), 1));
  const [filter, setFilter] = useState<EventKind | "all">("all");
  const [more, setMore] = useState(false);
  const [search, setSearch] = useState("");
  const [menu, setMenu] = useState(false);
  const [modal, setModal] = useState<{ event?: Item; day: string; kind: EventKind } | null>(null);
  const [data, setData] = useState<CalendarData>();
  const [inGoogle, setInGoogle] = useState<GoogleEvents>();
  const [members, setMembers] = useState<Member[]>([]);
  const [syncedAt, setSyncedAt] = useState<Date>();
  const [today, setToday] = useState(() => new Date());
  const [reads, setReads] = useState(0);
  const searchBox = useRef<HTMLInputElement>(null);

  const { from: fromDay, to: toDay } = rangeFor(view, anchor);
  const [from, to] = [isoDay(fromDay), isoDay(toDay)];
  const load = useCallback(() => {
    if (real) teamCalendar.load(from, to).then((d) => { setData(d); setSyncedAt(new Date()); }, (e: Error) => toast(e.message, "error"));
  }, [real, from, to]);
  useEffect(load, [load, projectId]);

  // The events that are only in Google Calendar, read separately so that a slow or failing Google never holds the page back.
  const readGoogle = !!data?.google?.connected && !!data.google.canSee;
  useEffect(() => {
    if (!real || !readGoogle) { setInGoogle(undefined); return; }
    let current = true;
    teamCalendar.loadGoogle(from, to).then((g) => { if (current) setInGoogle(g); }, () => { if (current) setInGoogle({ connected: true, events: [], error: "Google Calendar could not be read" }); });
    return () => { current = false; };
  }, [real, readGoogle, from, to, projectId, reads]);

  useEffect(() => {
    const project = currentProject();
    if (!real || !project) return;
    api<{ data: Member[] }>(`/orgs/${project.orgId}/members`).then((m) => setMembers(m.data), () => undefined);
  }, [real, projectId]);
  useEffect(() => {
    const timer = setInterval(() => setToday(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  // Ctrl or Cmd + K goes to the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); searchBox.current?.focus(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const goTo = (d: Date) => { setAnchor(d); setMini(new Date(d.getFullYear(), d.getMonth(), 1)); };
  const openDay = (d: Date) => { setView("day"); goTo(d); };
  const step = (dir: 1 | -1) => {
    if (view === "month") goTo(new Date(anchor.getFullYear(), anchor.getMonth() + dir, 1));
    else goTo(addDays(anchor, dir * (view === "week" ? 7 : view === "day" ? 1 : 30)));
  };

  // Every source as one list.
  const all = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const e of data?.events ?? []) {
      out.push({ key: `t-${e.id}`, source: "team", title: e.title, day: e.day, kind: e.kind, start: e.startsAt ? new Date(e.startsAt) : null, end: e.endsAt ? new Date(e.endsAt) : null, location: e.location, description: e.description, eventId: e.id, synced: e.synced, createdBy: e.createdBy, task: e.task });
    }
    for (const g of inGoogle?.events ?? []) {
      const timed = g.start && g.end;
      out.push({ key: `g-${g.id}`, source: "google", title: g.title, day: g.day, kind: "event", start: timed ? new Date(g.start!) : null, end: timed ? new Date(g.end!) : null, isPrivate: g.title === "Private event" });
    }
    for (const s of data?.scheduled ?? []) {
      out.push({ key: `r-${s.ruleId}-${s.at}`, source: "recurring", title: s.title, day: isoDay(new Date(s.at)), kind: "task", start: null, end: null, href: routes.recurring(projectId) });
    }
    for (const t of state.tasks) {
      if (t.dueAt && t.status !== "done") {
        out.push({ key: `d-${t.id}`, source: "task", title: `${taskKey(state, t)} · ${byId(state, t.assigneeId)?.name ?? "Unassigned"}`, day: isoDay(new Date(t.dueAt)), kind: "deadline", start: null, end: null, href: `${routes.kanban(projectId)}?task=${t.id}` });
      }
    }
    if (!real) {
      // The demo shows a made-up sprint rhythm.
      for (let d = new Date(from); isoDay(d) <= to; d = addDays(d, 1)) if (d.getDay() === 5 && d.getDate() % 14 < 7) out.push({ key: `s-${isoDay(d)}`, source: "sprint", title: "Sprint review", day: isoDay(d), kind: "meeting", start: null, end: null });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, inGoogle, state.tasks, real, from, to, projectId]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter((i) => (filter === "all" || i.kind === filter) && (!q || `${i.title} ${i.location ?? ""} ${i.createdBy?.name ?? ""}`.toLowerCase().includes(q))).sort(byTime);
  }, [all, filter, search]);
  const onDay = (d: Date) => shown.filter((i) => i.day === isoDay(d));

  const google = real && data?.google?.connected && data.google.canUse ? { canUse: true } : undefined;
  const open = (event?: Item, day = isoDay(anchor), kind: EventKind = "event") => setModal({ event, day, kind });
  const openItem = (item: Item) => open(item);

  const save = async (input: EventInput) => {
    const editing = modal?.event?.eventId;
    const made = editing ? await teamCalendar.update(editing, input) : await teamCalendar.add(input);
    setModal(null);
    // The event is kept here even when Google says no, so say so instead of calling it done.
    if (made?.googleError) toast(`Saved here, but not in Google Calendar: ${made.googleError}`, "error");
    else toast(editing ? "Event saved" : input.google ? "Event added, and made in Google Calendar" : "Event added");
    load();
    if (input.google || modal?.event?.synced) setReads((n) => n + 1);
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
      setModal(null);
      toast(answer?.notice ?? "Event deleted", answer?.notice ? "error" : undefined);
      load();
      setReads((n) => n + 1);
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };

  const refresh = () => { load(); setReads((n) => n + 1); };

  const weekFirst = mondayOf(anchor);
  const title = view === "month" ? monthTitle(anchor)
    : view === "day" ? dayTitle(anchor)
    : view === "week" ? `${shortDate(weekFirst)} – ${shortDate(addDays(weekFirst, 6))} ${addDays(weekFirst, 6).getFullYear()}`
    : `${shortDate(anchor)} – ${shortDate(addDays(anchor, 41))}`;

  const month = anchor.getMonth();
  const days = Array.from({ length: 42 }, (_, i) => addDays(fromDay, i));

  const upcoming = useMemo(() => {
    const now = today.getTime();
    return all.filter((i) => (i.start ? i.start.getTime() : parseDay(i.day).getTime() + 86_400_000) >= now && i.source !== "sprint")
      .sort((a, b) => (a.start?.getTime() ?? parseDay(a.day).getTime()) - (b.start?.getTime() ?? parseDay(b.day).getTime())).slice(0, 5);
  }, [all, today]);

  // The numbers of the month on screen.
  const stats = useMemo(() => {
    const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
    const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
    const inMonth = all.filter((i) => i.day >= isoDay(first) && i.day <= isoDay(last) && i.source !== "sprint");
    const finished = (i: Item) => (i.end ? i.end.getTime() : parseDay(i.day).getTime() + 86_400_000) <= today.getTime();
    const perDay = Array.from({ length: last.getDate() }, (_, n) => inMonth.filter((i) => i.day === isoDay(addDays(first, n))).length);
    return { total: inMonth.length, done: inMonth.filter(finished).length, coming: inMonth.filter((i) => !finished(i)).length, recurring: inMonth.filter((i) => i.source === "recurring").length, perDay };
  }, [all, anchor, today]);
  const peak = Math.max(1, ...stats.perDay);
  const spark = stats.perDay.map((n, i) => `${(i / Math.max(1, stats.perDay.length - 1)) * 160},${34 - (n / peak) * 30}`).join(" ");

  const miniDays = Array.from({ length: 42 }, (_, i) => addDays(mondayOf(mini), i));
  const busy = new Set(all.map((i) => i.day));
  const status = !real ? null : data?.google?.connected ? "connected" : "off";

  return (
    <div className="tc">
      <div className="tc-top">
        <label className="tc-search">
          <LuSearch aria-hidden />
          <input ref={searchBox} className="input" aria-label="Search events" placeholder="Search events, people, or projects…" value={search} onChange={(e) => setSearch(e.target.value)} />
          <kbd>⌘K</kbd>
        </label>
        <div className="tc-sync">
          {status === "connected" && <span className="tc-connected"><LuCheck aria-hidden /> Google Calendar Connected</span>}
          {status === "off" && <Link className="muted small" href={routes.tools(projectId)}>Google Calendar not connected</Link>}
          {real && (
            <span className="small muted" suppressHydrationWarning>
              Last sync: {syncedAt ? ago(syncedAt, today) : "not yet"}
              <button type="button" className="btn btn-ghost btn-sm" aria-label="Refresh" onClick={refresh}><LuRefreshCw aria-hidden /></button>
            </span>
          )}
        </div>
      </div>

      <PageHeader crumb={`${state.project.name} / Team calendar`} title="Team Calendar" subtitle="Due dates, events and scheduled work for the whole team."
        actions={
          <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>
            <div className="tc-tabs" role="tablist" aria-label="Calendar view">
              {VIEWS.map((v) => <button key={v.view} role="tab" aria-selected={view === v.view} className={clsx(view === v.view && "on")} onClick={() => setView(v.view)}>{v.label}</button>)}
            </div>
            <button className="btn btn-secondary btn-sm" aria-label="Previous" onClick={() => step(-1)}><LuChevronLeft /></button>
            <button className="btn btn-secondary btn-sm" onClick={() => goTo(new Date())}>Today</button>
            <button className="btn btn-secondary btn-sm" aria-label="Next" onClick={() => step(1)}><LuChevronRight /></button>
            {real && (
              <div className="tc-menu">
                <button className="btn btn-primary" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}><LuPlus aria-hidden /> New Event <LuChevronDown aria-hidden /></button>
                {menu && (
                  <div className="tc-menu-list" role="menu">
                    {KINDS.map((k) => <button key={k.kind} role="menuitem" onClick={() => { setMenu(false); open(undefined, isoDay(anchor), k.kind); }}>{KIND_ICON[k.kind]} {k.label}</button>)}
                  </div>
                )}
              </div>
            )}
          </div>
        } />

      {inGoogle?.error && <p className="small muted" role="status" style={{ marginBottom: 10 }}>Google Calendar could not be read, so its events are not shown: {inGoogle.error}</p>}
      {inGoogle?.more && <p className="small muted" role="status" style={{ marginBottom: 10 }}>Google Calendar has more events in this period than can be shown here.</p>}

      <div className="tc-body">
        <div className="tc-main">
          <div className="tc-filters">
            <h2 suppressHydrationWarning>{title}</h2>
            <div className="chip-group" role="group" aria-label="Filter by category">
              <button className="chip" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All</button>
              {KINDS.filter((k) => MAIN_KINDS.includes(k.kind) || more).map((k) => <button key={k.kind} className={clsx("chip", `k-${k.kind}`)} aria-pressed={filter === k.kind} onClick={() => setFilter(filter === k.kind ? "all" : k.kind)}>{k.label}</button>)}
              <button className="chip" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "More"} <LuChevronDown aria-hidden style={{ verticalAlign: "-2px" }} /></button>
            </div>
          </div>

          <div className="card" style={{ overflow: "hidden" }}>
            {view === "month" && (
              <div className="calendar" role="grid" aria-label="Month view">
                {WEEKDAYS.map((d) => <div key={d} className="cal-head" role="columnheader">{d}</div>)}
                {mounted && days.map((d) => {
                  const items = onDay(d);
                  return (
                    <div key={d.toISOString()} role="gridcell" className={clsx("cal-cell", d.getMonth() !== month && "other", sameDay(d, today) && "today")}>
                      <button type="button" className="cal-day tc-daybtn" aria-label={`Open ${dayTitle(d)}`} onClick={() => openDay(d)}>{d.getDate()}</button>
                      {items.slice(0, 3).map((i) => <Chip key={i.key} item={i} onOpen={openItem} />)}
                      {items.length > 3 && <button type="button" className="tc-more" onClick={() => openDay(d)}>+{items.length - 3} more</button>}
                    </div>
                  );
                })}
              </div>
            )}
            {view === "week" && mounted && <TimeGrid label="Week view" dates={Array.from({ length: 7 }, (_, i) => addDays(weekFirst, i))} items={onDay} today={today} onOpen={openItem} onPick={openDay} />}
            {view === "day" && mounted && <TimeGrid label="Day view" dates={[anchor]} items={onDay} today={today} onOpen={openItem} onPick={openDay} />}
            {view === "agenda" && mounted && (
              <div className="tc-agenda" aria-label="Agenda">
                {Array.from({ length: 42 }, (_, n) => addDays(anchor, n)).map((d) => ({ d, items: onDay(d) })).filter((g) => g.items.length).map((g) => (
                  <section key={g.d.toISOString()}>
                    <h3 className={clsx(sameDay(g.d, today) && "today")}>{dayTitle(g.d)}</h3>
                    {g.items.map((i) => <div key={i.key} className="tc-agenda-row"><span className="small muted">{i.start ? `${clock(i.start)}${i.end ? ` – ${clock(i.end)}` : ""}` : "All day"}</span><Chip item={i} compact onOpen={openItem} /></div>)}
                  </section>
                ))}
                {!shown.some((i) => i.day >= isoDay(anchor)) && <p className="muted" style={{ padding: 24 }}>Nothing is planned in the next six weeks.</p>}
              </div>
            )}
          </div>
        </div>

        <aside className="tc-side">
          <div className="card tc-box">
            <div className="row" style={{ marginBottom: 8 }}>
              <strong style={{ flex: 1 }} suppressHydrationWarning>{monthTitle(mini)}</strong>
              <button className="btn btn-ghost btn-sm" aria-label="Previous month" onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() - 1, 1))}><LuChevronLeft /></button>
              <button className="btn btn-ghost btn-sm" aria-label="Next month" onClick={() => setMini(new Date(mini.getFullYear(), mini.getMonth() + 1, 1))}><LuChevronRight /></button>
            </div>
            <div className="tc-mini" role="grid" aria-label="Mini calendar">
              {WEEKDAYS.map((d) => <span key={d} className="tc-mini-head">{d[0]}</span>)}
              {mounted && miniDays.map((d) => (
                <button key={d.toISOString()} type="button" aria-label={dayTitle(d)} className={clsx(d.getMonth() !== mini.getMonth() && "other", sameDay(d, today) && "today", sameDay(d, anchor) && "picked", busy.has(isoDay(d)) && "busy")} onClick={() => goTo(d)}>{d.getDate()}</button>
              ))}
            </div>
          </div>
          <div className="card tc-box">
            <div className="row" style={{ marginBottom: 8 }}>
              <strong style={{ flex: 1 }}>Upcoming Events</strong>
              <button className="btn btn-ghost btn-sm" onClick={() => { setView("agenda"); goTo(new Date()); }}>View All</button>
            </div>
            {mounted && upcoming.length === 0 && <p className="small muted">Nothing is coming up.</p>}
            {mounted && upcoming.map((i) => (
              <div key={i.key} className="tc-up">
                <span className={clsx("tc-up-icon", `k-${i.kind}`)}>{KIND_ICON[i.kind]}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong className="tc-up-title">{i.title}</strong>
                  <span className="small muted" suppressHydrationWarning>{parseDay(i.day).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · {i.start ? clock(i.start) : "All day"}</span>
                </span>
              </div>
            ))}
          </div>
        </aside>
      </div>

      <div className="tc-bottom">
        <div className="card tc-box">
          <div className="row" style={{ marginBottom: 10 }}><strong style={{ flex: 1 }}>Team Members</strong>{real && <Link className="btn btn-ghost btn-sm" href={routes.members(projectId)}>View All</Link>}</div>
          {members.length === 0 && <p className="small muted">{real ? "No members yet." : "Members belong to a real workspace."}</p>}
          {members.slice(0, 4).map((m, n) => (
            <div key={m.userId} className="tc-member">
              <Avatar employee={{ name: m.name, color: PALETTE[n % PALETTE.length], status: "active" }} size={32} />
              <span style={{ flex: 1 }}>{m.name}</span>
              <span className="badge">{m.role === "owner" ? "Owner" : m.role === "admin" ? "Admin" : m.role === "viewer" ? "Viewer" : "Member"}</span>
            </div>
          ))}
          {members.length > 4 && <p className="small muted">+{members.length - 4} more</p>}
        </div>
        <div className="card tc-box" data-testid="calendar-stats">
          <div className="row" style={{ marginBottom: 10 }}><strong style={{ flex: 1 }}>Event Statistics</strong><span className="small muted" suppressHydrationWarning>{monthTitle(anchor)}</span></div>
          <div className="tc-stats">
            <div><span className="muted small">Total Events</span><strong>{stats.total}</strong></div>
            <div><span className="muted small">Completed</span><strong>{stats.done}</strong></div>
            <div><span className="muted small">Upcoming</span><strong>{stats.coming}</strong></div>
            <div><span className="muted small">Recurring</span><strong>{stats.recurring}</strong></div>
          </div>
          <svg className="tc-spark" viewBox="0 0 160 36" preserveAspectRatio="none" role="img" aria-label="Events for each day of the month"><polyline points={spark} fill="none" stroke="var(--primary)" strokeWidth="2" /></svg>
        </div>
        <div className="card tc-box tc-promo">
          <strong>Stay Organized &amp; Productive!</strong>
          <p className="small">Plan meetings, deadlines and calls in one place, and add them to Google Calendar.</p>
          {real && <button className="btn btn-primary" onClick={() => open(undefined, isoDay(new Date()), "meeting")}>Create New Event →</button>}
        </div>
      </div>

      {modal && (
        <EventModal event={modal.event} projectId={projectId} day={modal.day} kind={modal.kind} google={google} onSave={save}
          onDelete={modal.event?.eventId ? () => removeEvent(modal.event!.eventId!) : undefined} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
