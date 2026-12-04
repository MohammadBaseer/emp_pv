"use client";

import { useCallback, useEffect, useState } from "react";
import { LuArrowLeft } from "react-icons/lu";
import { toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";

interface Detail {
  id: string; name: string; slug: string; plan: string; status: string; createdAt: string; suspensionReason: string | null;
  members: { userId: string; name: string; email: string; role: string; disabledAt: string | null }[];
  projects: { id: string; name: string; key: string; archivedAt: string | null }[];
  invitations: { id: string; email: string; role: string; expiresAt: string }[];
}

/** One customer: who is in it, its projects by name, and its open invitations. */
export function OrganizationDetail({ id, onBack }: { id: string; onBack: () => void }) {
  const [org, setOrg] = useState<Detail>();
  const [error, setError] = useState("");
  const [link, setLink] = useState<{ email: string; url: string }>();

  const load = useCallback(() => api<Detail>(`/admin/organizations/${id}`).then(setOrg, (e: Error) => setError(e.message)), [id]);
  useEffect(() => { void load(); }, [load]);

  const act = async (invitationId: string, method: "resend" | "revoke") => {
    const path = `/admin/organizations/${id}/invitations/${invitationId}`;
    try {
      if (method === "resend") setLink(await api<{ email: string; url: string }>(`${path}/resend`, "POST"));
      else {
        await api(path, "DELETE");
        setLink(undefined);
        toast("Invitation revoked");
      }
    } catch (e) {
      toast((e as Error).message, "error");
    }
    void load();
  };

  return (
    <div className="stack">
      <div><button className="btn btn-ghost btn-sm" onClick={onBack}><LuArrowLeft /> All organizations</button></div>
      {error && <p className="error-text" role="alert">{error}</p>}
      {org && (
        <>
          <div>
            <h2 style={{ margin: "0 0 4px" }}>{org.name}</h2>
            <p className="small muted" style={{ margin: 0 }} suppressHydrationWarning>
              {org.slug} · {org.plan} plan · {org.status} · created {formatDate(Date.parse(org.createdAt))}
              {org.suspensionReason ? ` · reason: ${org.suspensionReason}` : ""}
            </p>
          </div>
          <section className="card" aria-label="Organization members">
            <div className="card-pad" style={{ paddingBottom: 0 }}><div className="card-title">Members ({org.members.length})</div></div>
            {org.members.map((m) => (
              <div key={m.userId} className="list-row">
                <span style={{ flex: 1 }}><strong>{m.name}</strong> <span className="small faint">{m.email}</span></span>
                {m.disabledAt && <span className="badge">Disabled</span>}
                <span className="badge">{m.role}</span>
              </div>
            ))}
          </section>
          <section className="card" aria-label="Organization projects">
            <div className="card-pad" style={{ paddingBottom: 0 }}><div className="card-title">Projects ({org.projects.length})</div></div>
            {org.projects.map((p) => (
              <div key={p.id} className="list-row">
                <span style={{ flex: 1 }}>{p.name} <span className="small faint">{p.key}</span></span>
                {p.archivedAt && <span className="badge">Archived</span>}
              </div>
            ))}
          </section>
          {org.invitations.length > 0 && (
            <section className="card" aria-label="Open invitations">
              <div className="card-pad" style={{ paddingBottom: 0 }}><div className="card-title">Open invitations</div></div>
              {org.invitations.map((i) => (
                <div key={i.id} className="list-row">
                  <span style={{ flex: 1 }}>{i.email}</span>
                  <span className="badge">{i.role}</span>
                  <span className="small faint" suppressHydrationWarning>{Date.parse(i.expiresAt) > Date.now() ? "Expires" : "Expired"} {formatDate(Date.parse(i.expiresAt))}</span>
                  {i.role === "owner" && (
                    <>
                      <button className="btn btn-ghost btn-sm" aria-label={`Resend owner invitation to ${i.email}`} onClick={() => void act(i.id, "resend")}>Resend</button>
                      <button className="btn btn-ghost btn-sm" aria-label={`Revoke owner invitation to ${i.email}`} onClick={() => void act(i.id, "revoke")}>Revoke</button>
                    </>
                  )}
                </div>
              ))}
              {link && (
                <div className="card-pad">
                  <div className="small" style={{ marginBottom: 6 }}>New link for <strong>{link.email}</strong>. The old one no longer works.</div>
                  <input aria-label="Resent owner link" className="input mono" readOnly value={link.url} onFocus={(e) => e.target.select()} />
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
