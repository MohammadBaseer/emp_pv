"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  LuActivity, LuBell, LuChartColumn, LuBookOpen, LuCalendarDays, LuColumns3, LuRepeat, LuFileText, LuFolders, LuInbox, LuLayoutDashboard, LuLogOut,
  LuNetwork, LuOctagonX, LuUserCog, LuBuilding2, LuPanelLeftClose, LuPanelLeftOpen, LuPlug, LuRotateCcw, LuShieldCheck, LuSparkles, LuUsers,
} from "react-icons/lu";
import { LiveChat } from "@/features/conversation/LiveChat";
import { LIVE_CHAT } from "@/lib/open-conversation";
import { ConversationPanel } from "@/features/conversation/ConversationPanel";
import { api, type Me } from "@/lib/api";
import { signOut } from "@/lib/auth";
import { ConfirmEmail } from "./ConfirmEmail";
import { ProjectSwitcher } from "./ProjectSwitcher";
import { isDemo, markNotificationsRead, setKillSwitch } from "@/lib/workspace";
import { routes } from "@/lib/routes";
import { pendingApprovals } from "@/lib/selectors";
import { actions, useAppState } from "@/lib/store";
import { ui, useUI } from "@/lib/ui-store";
import { LuCpu } from "react-icons/lu";
import { ConfirmDialog, Modal, Toaster, toast } from "../ui";
import { formatDateTime } from "@/lib/format";

export function AppShell({ projectId, children }: { projectId: string; children: ReactNode }) {
  const state = useAppState();
  const { conversationId, sidebarCollapsed } = useUI();
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [platformAdmin, setPlatformAdmin] = useState(false);
  const [suspended, setSuspended] = useState<string[]>([]);
  const [managed, setManaged] = useState<string[]>([]);
  useEffect(() => {
    api<Me>("/me").then((me) => {
      setPlatformAdmin(me.isPlatformAdmin === true);
      setSuspended(me.organizations.filter((o) => o.status !== "active").map((o) => o.id));
      setManaged(me.organizations.filter((o) => o.role === "owner" || o.role === "admin").map((o) => o.id));
    }, () => setPlatformAdmin(false));
  }, [projectId]);
  const isSuspended = state.project.workspaces?.some((w) => suspended.includes(w.id) && w.projects.some((p) => p.id === projectId));
  // Only owners and admins may use the kill switch; in the demo anyone may.
  const mayStop = isDemo(projectId) || !!state.project.workspaces?.some((w) => managed.includes(w.id) && w.projects.some((p) => p.id === projectId));
  const toggleKillSwitch = async () => {
    const on = !state.killSwitch;
    try {
      await setKillSwitch(on);
      toast(on ? "All employees stopped" : "Employees can work again");
    } catch (e) {
      toast((e as Error).message, "error");
    }
  };
  const approvals = pendingApprovals(state).length;
  const unread = state.notifications.filter((n) => !n.read).length;

  const main = [
    { href: routes.dashboard(projectId), label: "Dashboard", icon: <LuLayoutDashboard />, exact: true },
    { href: routes.team(projectId), label: "Your team", icon: <LuNetwork /> },
    { href: routes.kanban(projectId), label: "Kanban", icon: <LuColumns3 /> },
    { href: routes.recurring(projectId), label: "Recurring tasks", icon: <LuRepeat /> },
    { href: routes.feedback(projectId), label: "Feedback", icon: <LuInbox /> },
    { href: routes.calendar(projectId), label: "Team calendar", icon: <LuCalendarDays /> },
    { href: routes.jobDescriptions(projectId), label: "Job descriptions", icon: <LuFileText /> },
    { href: routes.employees(projectId), label: "AI employees", icon: <LuUsers /> },
    { href: routes.tools(projectId), label: "Tools", icon: <LuPlug /> },
  ];
  const oversight = [
    { href: routes.approvals(projectId), label: "Approvals", icon: <LuShieldCheck />, badge: approvals },
    { href: routes.activity(projectId), label: "Activity", icon: <LuActivity /> },
    { href: routes.reports(projectId), label: "Reports", icon: <LuChartColumn /> },
    { href: routes.knowledge(projectId), label: "Knowledge", icon: <LuBookOpen /> },
    { href: routes.organization(projectId), label: "Organization", icon: <LuBuilding2 /> },
    { href: routes.members(projectId), label: "Members", icon: <LuUserCog /> },
    { href: routes.projects(projectId), label: "Projects", icon: <LuFolders /> },
    { href: routes.model(projectId), label: "AI model", icon: <LuCpu /> },
  ];
  const isActive = (href: string, exact?: boolean) => (exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));

  const navItem = (n: { href: string; label: string; icon: ReactNode; exact?: boolean; badge?: number }) => (
    <Link key={n.href} href={n.href} className={clsx("nav-item", isActive(n.href, n.exact) && "active")} aria-current={isActive(n.href, n.exact) ? "page" : undefined} title={sidebarCollapsed ? n.label : undefined}>
      {n.icon}
      <span className="nav-label">{n.label}</span>
      {!!n.badge && <span className="nav-badge" aria-label={`${n.badge} pending`}>{n.badge}</span>}
    </Link>
  );

  return (
    <div className="shell">
      <aside className={clsx("sidebar", sidebarCollapsed && "collapsed")} aria-label="Main navigation">
        <div className="brand">
          {state.project.workspaces ? (
            <ProjectSwitcher projectId={projectId} name={state.project.name} caption={state.project.orgName ?? ""} workspaces={state.project.workspaces} />
          ) : (
            <>
              <span className="brand-logo"><LuSparkles size={20} /></span>
              <div className="brand-text">
                <div className="brand-name">{state.project.name}</div>
                <div className="overline" style={{ fontSize: 10.5 }}>Project · AI team</div>
              </div>
            </>
          )}
          <button className="collapse-btn" onClick={ui.toggleSidebar} aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}>
            {sidebarCollapsed ? <LuPanelLeftOpen size={18} /> : <LuPanelLeftClose size={18} />}
          </button>
        </div>
        <nav className="nav">
          {main.map(navItem)}
          <div className="nav-section overline">Oversight</div>
          {oversight.map(navItem)}
        </nav>
        <div className="account">
          {menuOpen && (
            <div className="menu" role="menu">
              <button role="menuitem" onClick={() => { setBellOpen(true); setMenuOpen(false); }}>
                <LuBell size={16} /> Notifications{unread ? ` (${unread} new)` : ""}
              </button>
              {mayStop && (
                <button role="menuitem" onClick={() => { setMenuOpen(false); void toggleKillSwitch(); }}>
                  <LuOctagonX size={16} /> {state.killSwitch ? "Turn kill switch off" : "Stop all employees"}
                </button>
              )}
              {platformAdmin && (
                <button role="menuitem" onClick={() => { setMenuOpen(false); router.push(routes.admin()); }}>
                  <LuBuilding2 size={16} /> Platform admin
                </button>
              )}
              {isDemo(projectId) && (
                <button role="menuitem" onClick={() => { setMenuOpen(false); setConfirmReset(true); }}>
                  <LuRotateCcw size={16} /> Reset demo data
                </button>
              )}
              <button role="menuitem" onClick={() => { setMenuOpen(false); router.push(routes.security()); }}>
                <LuShieldCheck size={16} /> Security
              </button>
              <button role="menuitem" onClick={async () => { if (await signOut()) router.push(routes.login()); else toast("Could not sign out. Try again."); }}>
                <LuLogOut size={16} /> Sign out
              </button>
            </div>
          )}
          <button className="account-btn" onClick={() => setMenuOpen((v) => !v)} aria-haspopup="menu" aria-expanded={menuOpen}>
            <span className="avatar" style={{ width: 34, height: 34, fontSize: 13, background: "#2a2a35", boxShadow: "none" }}>{state.user.name[0]}</span>
            <span className="account-text" style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontWeight: 600, color: "var(--text-strong)" }}>{state.user.name}</span>
              <span className="small faint">{isDemo(projectId) ? "Demo workspace" : "Your workspace"}{unread ? ` · ${unread} new` : ""}</span>
            </span>
          </button>
        </div>
      </aside>
      <div className="main">
        <main className="content" id="main">
          <p className="small muted" data-testid="data-source" style={{ marginTop: 0 }}>
            {isDemo(projectId)
              ? <>Demo data, saved only in this browser. <Link href="/start">Go to your workspace</Link></>
              : "Your team, job descriptions and tasks are saved in the database. Other features are not connected yet; changes there are lost on reload."}
          </p>
          {isSuspended && (
            <div className="killswitch-banner" role="alert">
              <LuOctagonX /> This organization is suspended. You can look around, but nothing can be changed and its AI employees do not work.
            </div>
          )}
          {state.killSwitch && (
            <div className="killswitch-banner" role="alert">
              <LuOctagonX /> All AI employees are stopped. No runs will start until you turn the kill switch off.
              {mayStop && <button className="btn btn-sm btn-secondary" style={{ marginLeft: "auto" }} onClick={() => void toggleKillSwitch()}>Turn off</button>}
            </div>
          )}
          {!isDemo(state.project.id) && <ConfirmEmail />}
          {children}
        </main>
        {conversationId && (conversationId.startsWith(LIVE_CHAT)
          ? <LiveChat key={conversationId} employeeId={conversationId.slice(LIVE_CHAT.length)} />
          : <ConversationPanel key={conversationId} conversationId={conversationId} projectId={projectId} />)}
      </div>
      {confirmReset && (
        <ConfirmDialog
          title="Reset demo data?"
          body="This restores the sample team, tasks and conversations. Changes you made in this browser are lost."
          confirmLabel="Reset"
          danger
          onCancel={() => setConfirmReset(false)}
          onConfirm={() => { actions.resetDemo(); ui.closeConversation(); setConfirmReset(false); toast("Demo data reset"); }}
        />
      )}
      {bellOpen && (
        <Modal title="Notifications" onClose={() => setBellOpen(false)}
          footer={<button className="btn btn-secondary" disabled={!unread} onClick={() => void markNotificationsRead().catch((e: Error) => toast(e.message, "error"))}>Mark all as read</button>}>
          {state.notifications.length === 0 ? <p className="muted" style={{ margin: 0 }}>Nothing yet. You are told here when an employee needs your approval or finishes work.</p> : (
            <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Notifications">
              {state.notifications.map((n) => (
                <li key={n.id} style={{ opacity: n.read ? 0.65 : 1 }}>
                  <div className="row" style={{ gap: 8 }}>
                    {!n.read && <span aria-label="New" style={{ width: 8, height: 8, borderRadius: 4, background: "var(--accent)", flex: "none" }} />}
                    <strong>{n.text}</strong>
                  </div>
                  {n.body && <div className="small muted" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{n.body}</div>}
                  <div className="small faint">{formatDateTime(n.at)}{n.link && <> · <button type="button" className="link-btn" onClick={() => { setBellOpen(false); router.push(n.link!); }}>Open</button></>}</div>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      )}
      <Toaster />
    </div>
  );
}
