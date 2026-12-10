"use client";

import { useEffect, useState } from "react";
import { api, ROLE_RANK, type Me } from "@/lib/api";
import { useAppState } from "@/lib/store";

export type GoogleService = "gmail" | "calendar" | "drive" | "sheets";
export interface HubProvider {
  id: string; name: string; connect: "oauth" | "token" | "app"; available: boolean;
  scopeFields: { key: string; label: string }[];
  capabilities: { id: string; label: string; class: "read" | "write" | "destructive" }[];
  connection: { accountLabel: string; status: "connected" | "needs_reconnect"; checkedAt: string | null; createdAt: string } | null;
}
export interface HubAccess { employeeId: string; provider: string; level: "read" | "write"; scope: { gmailQuery?: string; driveFolderId?: string; driveFolderName?: string; sheetId?: string; sheetTitle?: string } }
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

/** What an employee may do with a service; undefined when the service is not working or the employee has no access. */
export function grantOf(hub: Hub | undefined, employeeId: string, service: GoogleService): HubAccess | undefined {
  if (hub?.providers.find((p) => p.id === service)?.connection?.status !== "connected") return undefined;
  return hub.access.find((a) => a.employeeId === employeeId && a.provider === service);
}

/** One sentence for an employee's access to one service, in the words the pages use. */
export function describeAccess(service: GoogleService, grant: HubAccess | undefined): string {
  if (!grant) return "No access";
  const write = grant.level === "write";
  if (service === "gmail") return write ? "Reads and drafts emails" : "Reads emails";
  if (service === "calendar") return write ? "Reads and drafts calendar events" : "Reads the calendar";
  if (service === "sheets") {
    if (!grant.scope.sheetId) return "Choose a spreadsheet to use";
    return `${write ? "Reads and drafts changes to" : "Reads"} the spreadsheet ${grant.scope.sheetTitle ?? ""}`.trim();
  }
  return grant.scope.driveFolderId ? `Reads the folder ${grant.scope.driveFolderName ?? ""}`.trim() : "Choose a folder to read";
}
