"use client";

import clsx from "clsx";
import { Fragment, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LuCircleAlert, LuCircleCheck, LuX } from "react-icons/lu";
import { initials, timeAgo, waveformBars } from "@/lib/format";
import { parseInline, parseMarkdown } from "@/lib/markdown";
import { statusLabel } from "@/lib/selectors";
import type { Employee, Integration } from "@/lib/types";

// ---------- Avatar & status ----------
export function Avatar({ employee, size = 44 }: { employee: Pick<Employee, "name" | "color" | "status">; size?: number }) {
  return (
    <span
      className={clsx("avatar", employee.status === "fired" && "fired", employee.status === "paused" && "paused")}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.36), background: `linear-gradient(135deg, ${employee.color}, ${employee.color}cc)` }}
      aria-hidden="true"
    >
      {initials(employee.name)}
    </span>
  );
}

export function Waveform({ seed, mode, count = 24 }: { seed: string; mode: "live" | "flat" | "disabled"; count?: number }) {
  const bars = waveformBars(seed, count);
  return (
    <span className={clsx("waveform", mode)} aria-hidden="true">
      {bars.map((h, i) => (
        <span key={i} style={{ height: mode === "flat" ? 3 : `${Math.round(h * 22)}px`, animationDelay: `${(i % 7) * 0.11}s` }} />
      ))}
    </span>
  );
}

export function StatusLabel({ employee, withWave = true }: { employee: Employee; withWave?: boolean }) {
  const label = statusLabel(employee);
  const dot = employee.status === "fired" ? "disabled" : employee.status === "paused" ? "paused" : employee.presence;
  const mode = employee.status === "fired" ? "disabled" : employee.status === "paused" || employee.presence === "idle" ? "flat" : "live";
  return (
    <span className="status" data-testid={`status-${employee.id}`}>
      <span className={clsx("dot", dot)} />
      <span>{label}</span>
      {withWave && <Waveform seed={employee.id} mode={mode} count={16} />}
    </span>
  );
}

// ---------- Integration tile (lettered tile instead of third-party logos) ----------
const APP_COLORS: Record<string, string> = {
  github: "#24292f", slack: "#4a154b", gmail: "#d93025", gcal: "#1a73e8", notion: "#191919",
  linear: "#5e6ad2", figma: "#a259ff", sentry: "#362d59", gdrive: "#188038", vercel: "#000000",
};
export function AppTile({ integration, size = "md" }: { integration: Pick<Integration, "id" | "name">; size?: "sm" | "md" }) {
  const letters = integration.name.split(" ").map((w) => w[0]).join("").slice(0, 2);
  return (
    <span className={clsx("app-tile", size === "sm" && "sm")} style={{ background: APP_COLORS[integration.id] ?? "#7c5cfa" }} title={integration.name} aria-label={integration.name}>
      {letters}
    </span>
  );
}

// ---------- Layout ----------
export function PageHeader({ crumb, title, subtitle, actions }: { crumb: string; title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <div className="crumb overline">{crumb}</div>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

export function EmptyState({ icon, title, body, action }: { icon?: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <h3>{title}</h3>
      {body && <p style={{ margin: 0, maxWidth: 420 }}>{body}</p>}
      {action && <div style={{ marginTop: 8 }}>{action}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void; label: string }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((t) => (
        <button key={t.id} role="tab" className="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="switch" disabled={disabled} onClick={() => onChange(!checked)} />;
}

export function TimeAgo({ at }: { at?: number }) {
  // Relative time differs between server and client render by a few seconds; that's expected.
  return <span suppressHydrationWarning>{timeAgo(at)}</span>;
}

// ---------- Dialogs ----------
export function Modal({ title, onClose, children, wide, footer }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; footer?: ReactNode }) {
  const titleId = useId();
  const ref = useRef<HTMLDivElement>(null);
  // Callers pass a new onClose on every render. Keeping it in a ref means the focus below happens once, when the dialog
  // opens: otherwise every keystroke in a form would move the cursor back to the first field.
  const closing = useRef(onClose);
  useEffect(() => { closing.current = onClose; });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const first = ref.current?.querySelector<HTMLElement>("input, textarea, select, button:not([data-close])");
    first?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closing.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, []);
  // Rendered into <body>: inside a positioned parent such as the sidebar, page content could paint over it.
  return createPortal(
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={clsx("modal", wide && "wide")} role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <div className="row" style={{ alignItems: "flex-start" }}>
          <h2 id={titleId}>{title}</h2>
          <button className="btn btn-ghost btn-sm" style={{ marginLeft: "auto" }} onClick={onClose} aria-label="Close" data-close>
            <LuX />
          </button>
        </div>
        {children}
        {footer && <div className="modal-actions">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({ title, body, detail, confirmLabel, danger, onConfirm, onCancel, children }: {
  title: string; body: string; detail?: ReactNode; confirmLabel: string; danger?: boolean; onConfirm: () => void; onCancel: () => void; children?: ReactNode;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button className="btn btn-ghost" onClick={onCancel}>Cancel</button>
          <button className={clsx("btn", danger ? "btn-danger" : "btn-primary")} onClick={onConfirm}>{confirmLabel}</button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>{body}</p>
      {detail && <div className="card card-pad" style={{ background: "var(--bg-muted)", boxShadow: "none" }}>{detail}</div>}
      {children}
    </Modal>
  );
}

// ---------- Markdown ----------
function Inline({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((t, i) =>
        t.bold ? <strong key={i}>{t.text}</strong> : t.italic ? <em key={i}>{t.text}</em> : t.code ? <code key={i}>{t.text}</code> : <Fragment key={i}>{t.text}</Fragment>,
      )}
    </>
  );
}
export function Markdown({ source }: { source: string }) {
  return (
    <div className="md">
      {parseMarkdown(source).map((b, i) => {
        switch (b.type) {
          // Headings are shifted down one level so embedded Markdown never adds a second <h1> to the page.
          case "h1": return <h2 key={i} className="md-h1"><Inline text={b.text} /></h2>;
          case "h2": return <h3 key={i} className="md-h2"><Inline text={b.text} /></h3>;
          case "h3": return <h4 key={i} className="md-h3"><Inline text={b.text} /></h4>;
          case "quote": return <blockquote key={i}><Inline text={b.text} /></blockquote>;
          case "p": return <p key={i}><Inline text={b.text} /></p>;
          case "ul": return <ul key={i}>{b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}</ul>;
          case "ol": return <ol key={i}>{b.items.map((it, j) => <li key={j}><Inline text={it} /></li>)}</ol>;
        }
      })}
    </div>
  );
}

// ---------- Toasts ----------
type Toast = { id: number; text: string; kind: "success" | "error" };
let toasts: Toast[] = [];
const toastListeners = new Set<() => void>();
const emitToasts = () => toastListeners.forEach((l) => l());
export function toast(text: string, kind: Toast["kind"] = "success") {
  const id = Date.now() + Math.random();
  toasts = [...toasts, { id, text, kind }];
  emitToasts();
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id);
    emitToasts();
  }, 3500);
}
const EMPTY: Toast[] = [];
export function Toaster() {
  const list = useSyncExternalStore(
    (l) => { toastListeners.add(l); return () => toastListeners.delete(l); },
    () => toasts,
    () => EMPTY,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={clsx("toast", t.kind === "error" && "error")}>
          {t.kind === "error" ? <LuCircleAlert /> : <LuCircleCheck />}
          {t.text}
        </div>
      ))}
    </div>
  );
}

/** Call `onEscape` on Escape, unless a modal dialog is open on top (it closes first). */
export function useEscape(onEscape: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !document.querySelector(".modal")) onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onEscape]);
}

/** Returns true after the first client render (for client-only UI such as live timers). */
export function useMounted() {
  const [m, setM] = useState(false);
  useEffect(() => setM(true), []);
  return m;
}
