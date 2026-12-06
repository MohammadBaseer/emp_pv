"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type GmailLevel = "read" | "send";
/** One employee's own Gmail account. */
export interface GmailAccount {
  employeeId: string; email: string; readQuery: string; level: GmailLevel; status: "connected" | "revoked"; checkedAt: string | null; connectedAt: string;
}
export interface GmailConnections {
  accounts: GmailAccount[];
  /** Whether a super admin has set up the app with Google and the server can store secrets. */
  available: boolean;
}

/** The open project's Gmail accounts, one per employee. Admins change them; everyone sees them, never a token. */
export function useGmail() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}`;
  const [connection, setConnection] = useState<GmailConnections>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<GmailConnections>(`${url}/gmail`), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type GmailState = ReturnType<typeof useGmail>;
