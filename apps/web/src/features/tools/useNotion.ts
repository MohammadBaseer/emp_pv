"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type NotionLevel = "none" | "read" | "write";
export interface NotionItem { id: string; kind: "page" | "database"; title: string }
export interface NotionConnection {
  connected: boolean; workspaceName: string | null; botName: string | null; status: "connected" | "revoked" | null; checkedAt: string | null; connectedAt: string | null;
  items: NotionItem[]; access: { employeeId: string; level: Exclude<NotionLevel, "none"> }[];
  /** Whether the server can store the token. */
  available: boolean;
  /** Whether the server can open the service's own sign-in window. */
  signIn: boolean;
}

/** The open project's Notion connection. Admins change it; everyone sees it, never the token. */
export function useNotion() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/notion`;
  const [connection, setConnection] = useState<NotionConnection>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<NotionConnection>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setConnection(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, connection, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}
export type NotionState = ReturnType<typeof useNotion>;
