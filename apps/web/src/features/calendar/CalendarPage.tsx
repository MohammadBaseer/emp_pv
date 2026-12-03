"use client";

import clsx from "clsx";
import Link from "next/link";
import { useState } from "react";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";
import { PageHeader, useMounted } from "@/components/ui";
import { routes } from "@/lib/routes";
import { byId, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const sameDay = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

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

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Team calendar`} title="Team calendar" subtitle="Due dates, sprint boundaries and scheduled work for the whole team."
        actions={
          <div className="row">
            <button className="btn btn-secondary btn-sm" aria-label="Previous month" onClick={() => setOffset(offset - 1)}><LuChevronLeft /></button>
            <strong style={{ minWidth: 150, textAlign: "center" }} suppressHydrationWarning>{month.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</strong>
            <button className="btn btn-secondary btn-sm" aria-label="Next month" onClick={() => setOffset(offset + 1)}><LuChevronRight /></button>
            {offset !== 0 && <button className="btn btn-ghost btn-sm" onClick={() => setOffset(0)}>Today</button>}
          </div>
        } />
      <div className="card" style={{ overflow: "hidden" }}>
        <div className="calendar" role="grid" aria-label="Month view">
          {WEEKDAYS.map((d) => <div key={d} className="cal-head" role="columnheader">{d}</div>)}
          {mounted && days.map((d) => {
            const events = due.filter((t) => sameDay(new Date(t.dueAt!), d));
            const sprintEnd = d.getDay() === 5 && d.getDate() % 14 < 7;
            return (
              <div key={d.toISOString()} role="gridcell" className={clsx("cal-cell", d.getMonth() !== month.getMonth() && "other", sameDay(d, today) && "today")}>
                <span className="cal-day">{d.getDate()}</span>
                {sprintEnd && <span className="cal-event sprint">Sprint review</span>}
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
