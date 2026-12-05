"use client";

import Link from "next/link";
import { LuArrowRight, LuCircleAlert, LuPlug, LuShieldCheck, LuUsers } from "react-icons/lu";
import { AppTile, Avatar, EmptyState, PageHeader, StatusLabel, TimeAgo } from "@/components/ui";
import { money } from "@/lib/format";
import { routes } from "@/lib/routes";
import { activeTeammates, byId, pendingApprovals, recentActivities, taskKey } from "@/lib/selectors";
import { useAppState } from "@/lib/store";
import { RecentActivity } from "@/features/oversight/ActivityFeed";
import { isDemo } from "@/lib/workspace";

export function DashboardPage({ projectId }: { projectId: string }) {
  const state = useAppState();
  const team = activeTeammates(state);
  const approvals = pendingApprovals(state);
  const failed = state.tasks.filter((t) => t.status === "failed");
  const review = state.tasks.filter((t) => t.status === "needs_review");
  const broken = state.integrations.filter((i) => i.status === "needs_reauth");
  const spent = state.employees.reduce((s, e) => s + e.spentCents, 0);
  const budget = state.employees.filter((e) => e.status !== "fired").reduce((s, e) => s + e.monthlyBudgetCents, 0);
  const kpis = [
    { label: "Done", value: state.tasks.filter((t) => t.status === "done").length },
    { label: "In progress", value: state.tasks.filter((t) => t.status === "in_progress").length },
    { label: "Waiting for you", value: approvals.length + review.length },
    { label: "Spend this month", value: money(spent), sub: `of ${money(budget)} budget` },
  ];
  const attention = [
    ...approvals.map((a) => ({ id: a.id, icon: <LuShieldCheck color="var(--warning)" />, text: a.summary, href: routes.approvals(projectId), cta: "Review" })),
    ...review.map((t) => ({ id: t.id, icon: <LuArrowRight color="var(--primary)" />, text: `${taskKey(state, t)} “${t.title}” is ready for review`, href: `${routes.kanban(projectId)}?task=${t.id}`, cta: "Open" })),
    ...failed.map((t) => ({ id: t.id, icon: <LuCircleAlert color="var(--danger)" />, text: `${taskKey(state, t)} “${t.title}” failed`, href: `${routes.kanban(projectId)}?task=${t.id}`, cta: "Fix" })),
    ...broken.map((i) => ({ id: i.id, icon: <LuPlug color="var(--danger)" />, text: `${i.name} needs to be reconnected`, href: routes.tools(projectId), cta: "Reconnect" })),
  ];

  return (
    <>
      <PageHeader crumb={`${state.project.name} / Sprint ${String(state.project.sprint).padStart(2, "0")}`} title={`Good to see you, ${state.user.name}.`} subtitle="Here is what your team is doing and what needs you." />
      <div className="grid grid-4" style={{ marginBottom: 20 }}>
        {kpis.map((k) => (
          <div key={k.label} className="card kpi" data-testid={`kpi-${k.label}`}>
            <div className="overline">{k.label}</div>
            <div className="value">{k.value}</div>
            {k.sub && <div className="small muted">{k.sub}</div>}
          </div>
        ))}
      </div>
      <div className="grid grid-2" style={{ marginBottom: 20 }}>
        <section className="card card-pad">
          <div className="card-title">Needs your attention</div>
          {attention.length === 0 ? <EmptyState title="All clear" body="Nothing is waiting for you right now." /> : (
            <div>
              {attention.slice(0, 6).map((a) => (
                <div key={a.id} className="list-row" style={{ padding: "12px 0" }}>
                  {a.icon}<span style={{ flex: 1 }}>{a.text}</span>
                  <Link href={a.href} className="btn btn-secondary btn-sm">{a.cta}</Link>
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="card card-pad">
          <div className="row"><div className="card-title">Team now</div><Link className="link-btn" style={{ marginLeft: "auto" }} href={routes.team(projectId)}>Org chart</Link></div>
          {team.length === 0 ? <EmptyState icon={<LuUsers />} title="No teammates yet" action={<Link className="btn btn-primary" href={routes.hire(projectId)}>Hire your first teammate</Link>} /> : team.map((e) => (
            <Link key={e.id} href={routes.employee(projectId, e.id)} className="list-row" style={{ padding: "12px 0" }}>
              <Avatar employee={e} size={34} />
              <span style={{ flex: 1 }}><strong>{e.name}</strong><br /><span className="small muted">{e.focus || e.title}</span></span>
              <StatusLabel employee={e} />
            </Link>
          ))}
        </section>
      </div>
      <section className="card card-pad">
        <div className="row"><div className="card-title">Recent activity</div><Link className="link-btn" style={{ marginLeft: "auto" }} href={routes.activity(projectId)}>View all</Link></div>
        {!isDemo(projectId) ? <RecentActivity /> : recentActivities(state).slice(0, 5).map((a) => {
          const e = byId(state, a.employeeId);
          const i = state.integrations.find((x) => x.id === a.integrationId);
          return (
            <div key={a.id} className="list-row" style={{ padding: "12px 0" }}>
              {i ? <AppTile integration={i} size="sm" /> : null}
              <span style={{ flex: 1 }}><strong>{e?.name ?? "System"}</strong> · {a.summary}</span>
              <span className="small faint"><TimeAgo at={a.at} /></span>
            </div>
          );
        })}
      </section>
    </>
  );
}
