"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";

interface Totals {
  users: { total: number; disabled: number };
  organizations: { total: number; suspended: number };
  projects: { total: number; archived: number };
  pendingInvitations: number;
}

/** The platform in numbers. Each card opens its list. */
export function Overview({ onOpen }: { onOpen: (tab: "users" | "customers" | "projects" | "invitations") => void }) {
  const [totals, setTotals] = useState<Totals>();
  const [error, setError] = useState("");
  useEffect(() => { api<Totals>("/admin/overview").then(setTotals, (e: Error) => setError(e.message)); }, []);

  if (error) return <p className="error-text" role="alert">{error}</p>;
  if (!totals) return <p className="muted small">Loading…</p>;
  const cards = [
    { tab: "customers", label: "Organizations", value: totals.organizations.total, note: `${totals.organizations.suspended} suspended` },
    { tab: "users", label: "Users", value: totals.users.total, note: `${totals.users.disabled} disabled` },
    { tab: "projects", label: "Projects", value: totals.projects.total, note: `${totals.projects.archived} archived` },
    { tab: "invitations", label: "Pending invitations", value: totals.pendingInvitations, note: "not yet accepted" },
  ] as const;
  return (
    <div className="grid grid-4">
      {cards.map((c) => (
        <button key={c.label} className="card card-pad" style={{ textAlign: "left", border: 0, cursor: "pointer" }} data-testid="total" onClick={() => onOpen(c.tab)}>
          <div className="overline">{c.label}</div>
          <div style={{ fontSize: 32, fontWeight: 700, color: "var(--text-strong)" }}>{c.value}</div>
          <div className="small faint">{c.note}</div>
        </button>
      ))}
    </div>
  );
}
