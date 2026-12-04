"use client";

import { useState } from "react";
import { LuFolders } from "react-icons/lu";
import { EmptyState } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { Pager } from "./Pager";
import { usePage } from "./usePage";

interface Project { id: string; name: string; key: string; createdAt: string; archivedAt: string | null; organization: string }

/** Every project on the platform, by name only: platform admins do not open customers' work. */
export function Projects() {
  const [q, setQ] = useState("");
  const [state, setState] = useState("");
  const { rows, total, offset, setOffset, error } = usePage<Project>("/admin/projects", { q: q.trim(), state });

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: "wrap" }}>
        <input className="input" style={{ width: 280 }} aria-label="Search projects" placeholder="Search by project or organization" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="select" style={{ width: "auto" }} aria-label="Filter by state" value={state} onChange={(e) => setState(e.target.value)}>
          <option value="">All projects</option>
          <option value="active">Active</option>
          <option value="archived">Archived</option>
        </select>
      </div>
      <section className="card" aria-label="Projects" style={{ overflowX: "auto" }}>
        {error && <p className="error-text card-pad" role="alert">{error}</p>}
        {!rows && !error && <p className="muted small card-pad">Loading…</p>}
        {rows?.length === 0 && <EmptyState icon={<LuFolders />} title="No projects" body={q || state ? "Nothing matches." : "Customers have not created any yet."} />}
        {!!rows?.length && (
          <table className="table">
            <thead><tr><th>Project</th><th>Organization</th><th>Created</th><th>State</th></tr></thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} data-testid="platform-project-row">
                  <td><strong>{p.name}</strong> <span className="small faint">{p.key}</span></td>
                  <td>{p.organization}</td>
                  <td className="small" suppressHydrationWarning>{formatDate(Date.parse(p.createdAt))}</td>
                  <td><span className="badge">{p.archivedAt ? "Archived" : "Active"}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager offset={offset} total={total} onChange={setOffset} />
      </section>
    </div>
  );
}
