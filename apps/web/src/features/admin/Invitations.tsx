"use client";

import { useCallback, useEffect, useState } from "react";
import { LuCopy, LuMailPlus, LuRefreshCw, LuSend, LuTrash2 } from "react-icons/lu";
import { ConfirmDialog, EmptyState, toast } from "@/components/ui";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";

type Status = "pending" | "accepted" | "expired" | "revoked";
interface Invitation { id: string; email: string; status: Status; createdAt: string; expiresAt: string; organization: string | null }
interface Link { email: string; url: string; emailed: boolean }
const BADGE: Record<Status, string> = { pending: "badge warning", accepted: "badge success", expired: "badge", revoked: "badge danger" };
const PAGE = 50;
const title = (s: string) => s[0].toUpperCase() + s.slice(1);

/** Invitations to start a new organization. The invited person names it and becomes its owner. */
export function Invitations() {
  const [rows, setRows] = useState<Invitation[]>();
  const [more, setMore] = useState(false);
  const [status, setStatus] = useState<Status | "">("");
  const [q, setQ] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<Link | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<Invitation | null>(null);

  const load = useCallback(async (before?: string) => {
    const query = new URLSearchParams({ limit: String(PAGE), ...(status && { status }), ...(q.trim() && { q: q.trim() }), ...(before && { before }) });
    try {
      const { data } = await api<{ data: Invitation[] }>(`/admin/invitations?${query}`);
      setRows((current) => (before ? [...(current ?? []), ...data] : data));
      setMore(data.length === PAGE);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [status, q]);
  useEffect(() => { void load(); }, [load]);

  /** Sending and resending both give a new link, shown once. */
  const send = async (path: string, body?: object) => {
    setBusy(true);
    setError("");
    try {
      setLink(await api<Link>(path, "POST", body));
      setEmail("");
      void load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const invite = () => {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError("Enter a valid email address.");
    void send("/admin/invitations", { email: email.trim() });
  };
  const revoke = async (invitation: Invitation) => {
    setRevoking(null);
    try {
      await api(`/admin/invitations/${invitation.id}`, "DELETE");
      setLink(null);
      toast("Invitation revoked");
    } catch (e) {
      toast((e as Error).message, "error");
    }
    void load();
  };

  return (
    <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) 380px", alignItems: "start" }}>
      <div className="stack">
        <div className="row" style={{ flexWrap: "wrap" }}>
          <input className="input" style={{ width: 260 }} aria-label="Search by email" placeholder="Search by email" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="select" style={{ width: "auto" }} aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as Status | "")}>
            <option value="">All statuses</option>
            {(Object.keys(BADGE) as Status[]).map((s) => <option key={s} value={s}>{title(s)}</option>)}
          </select>
        </div>
        <section className="card" aria-label="Invitations" style={{ overflowX: "auto" }}>
          {!rows ? <p className="muted small card-pad">Loading…</p> : rows.length === 0 ? <EmptyState icon={<LuMailPlus />} title="No invitations" body={status || q ? "Nothing matches." : "Invite the first person on the right."} /> : (
            <table className="table">
              <thead><tr><th>Email</th><th>Status</th><th>Organization</th><th>Sent</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {rows.map((i) => (
                  <tr key={i.id} data-testid="platform-invitation-row">
                    <td><strong>{i.email}</strong></td>
                    <td><span className={BADGE[i.status]}>{title(i.status)}</span></td>
                    <td>{i.organization ?? <span className="faint">—</span>}</td>
                    <td className="small" suppressHydrationWarning>{formatDate(Date.parse(i.createdAt))}</td>
                    <td>
                      {(i.status === "pending" || i.status === "expired") && (
                        <div className="row" style={{ justifyContent: "flex-end" }}>
                          <button className="btn btn-ghost btn-sm" aria-label={`Resend invitation to ${i.email}`} disabled={busy} onClick={() => void send(`/admin/invitations/${i.id}/resend`)}><LuRefreshCw /> Resend</button>
                          <button className="btn btn-ghost btn-sm" aria-label={`Revoke invitation to ${i.email}`} onClick={() => setRevoking(i)}><LuTrash2 /></button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {more && <div className="card-pad"><button className="btn btn-secondary btn-sm" onClick={() => void load(rows!.at(-1)!.createdAt)}>Load older</button></div>}
        </section>
      </div>
      <section className="card card-pad stack" aria-label="Invite a new owner">
        <div className="card-title"><LuSend /> Invite a new owner</div>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); invite(); }} noValidate>
          <div className="field"><label htmlFor="signup-email">Their email</label><input id="signup-email" className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <span className="small faint">They name their own organization and become its owner.</span></div>
          {error && <p className="error-text" role="alert" style={{ margin: 0 }}>{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={busy}>Send invitation</button>
        </form>
        {link && (
          <div className="card card-pad" style={{ background: "var(--primary-50)", boxShadow: "none" }} data-testid="signup-link">
            <div className="small" style={{ marginBottom: 6 }}>{link.emailed ? <>Emailed to <strong>{link.email}</strong>. You can also send the link yourself.</> : <>Send this link to <strong>{link.email}</strong>.</>} It works once and expires in 7 days.</div>
            <input aria-label="New owner invitation link" className="input mono" readOnly value={link.url} onFocus={(e) => e.target.select()} />
            <button className="btn btn-secondary btn-sm" style={{ marginTop: 8 }} onClick={() => void navigator.clipboard.writeText(link.url).then(() => toast("Link copied"), () => toast("Copy failed", "error"))}><LuCopy /> Copy link</button>
          </div>
        )}
      </section>
      {revoking && (
        <ConfirmDialog title="Revoke this invitation?" body={`The link sent to ${revoking.email} stops working.`} confirmLabel="Revoke" danger
          onCancel={() => setRevoking(null)} onConfirm={() => void revoke(revoking)} />
      )}
    </div>
  );
}
