"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type GoogleService = "calendar" | "drive";
/** One employee's own Google account for Calendar or Drive. */
export interface GoogleAccount {
  employeeId: string; service: GoogleService; email: string; level: "read" | "write"; folderId: string | null; folderName: string | null;
  status: "connected" | "revoked"; checkedAt: string | null; connectedAt: string;
}
export interface GoogleAccounts {
  accounts: GoogleAccount[];
  /** Whether a super admin has set up the app with Google and the server can store secrets. */
  available: boolean;
}

/** The open project's Calendar and Drive accounts, one per employee and service. Admins change them; everyone sees them, never a token. */
export function useGoogleAccounts() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}`;
  const [connection, setConnection] = useState<GoogleAccounts>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<GoogleAccounts>(`${url}/google-accounts`), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type GoogleAccountsState = ReturnType<typeof useGoogleAccounts>;
