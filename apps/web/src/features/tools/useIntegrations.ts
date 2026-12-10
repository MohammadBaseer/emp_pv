"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export interface HubProvider {
  id: string; name: string; connect: "oauth" | "token" | "app"; available: boolean;
  scopeFields: { key: string; label: string }[];
  capabilities: { id: string; label: string; class: "read" | "write" | "destructive" }[];
  connection: { accountLabel: string; status: "connected" | "needs_reconnect"; checkedAt: string | null; createdAt: string } | null;
}
export interface HubAccess { employeeId: string; provider: string; level: "read" | "write"; scope: Record<string, unknown> }
export interface Hub { providers: HubProvider[]; access: HubAccess[] }

/** The open project's Integration Tools: what is connected and what each employee may do. Admins change it; everyone sees it, never a credential. */
export function useIntegrations() {
  const state = useAppState();
  const projectId = state.project.id;
  const orgId = state.project.workspaces?.find((w) => w.projects.some((p) => p.id === projectId))?.id ?? "";
  const url = `/orgs/${orgId}/projects/${projectId}/integrations`;
  const [hub, setHub] = useState<Hub>();
  const [canChange, setCanChange] = useState(false);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    Promise.all([api<Hub>(url), api<Me>("/me")]).then(([loaded, me]) => {
      setHub(loaded);
      const role = me.organizations.find((o) => o.id === orgId)?.role;
      setCanChange(!!role && ROLE_RANK[role] >= ROLE_RANK.admin);
    }, (e: Error) => setError(e.message));
  }, [orgId, url, version]);

  return { url, hub, canChange, error, setError, reload: () => setVersion((v) => v + 1) };
}

export interface GoogleGrant {
  level: "read" | "write";
  gmail: boolean; calendar: boolean; drive: boolean;
  gmailQuery: string; folderId: string | null; folderName: string | null;
}

/** What one employee may do with the project's Google account; undefined when it is not connected or the employee has no access. */
export function googleGrant(hub: Hub | undefined, employeeId: string): GoogleGrant | undefined {
  const google = hub?.providers.find((p) => p.id === "google");
  const grant = hub?.access.find((a) => a.employeeId === employeeId && a.provider === "google");
  if (!grant || google?.connection?.status !== "connected") return undefined;
  const scope = grant.scope as { services?: string[]; gmailQuery?: string; driveFolderId?: string; driveFolderName?: string };
  const on = (name: string) => !scope.services || scope.services.includes(name);
  return { level: grant.level, gmail: on("gmail"), calendar: on("calendar"), drive: on("drive"), gmailQuery: scope.gmailQuery ?? "", folderId: scope.driveFolderId ?? null, folderName: scope.driveFolderName ?? null };
}

/** One sentence for an employee's Google access, in the words the pages use. */
export function describeGoogle(grant: GoogleGrant | undefined): string {
  if (!grant) return "No access to Google.";
  const write = grant.level === "write";
  const parts = [
    grant.gmail && (write ? "reads and drafts emails" : "reads emails"),
    grant.calendar && (write ? "reads and drafts calendar events" : "reads the calendar"),
    grant.drive && (grant.folderId ? `reads the Drive folder ${grant.folderName ?? ""}`.trim() : "Drive (no folder chosen yet)"),
  ].filter(Boolean);
  return parts.length ? `${parts.join(", ")}.` : "No access to Google.";
}
