// The project's Google connections as the employees' tools see them (docs/architecture/integration-hub.md).
// Gmail, Calendar, Drive and Sheets are connected separately: each is one row of `integrations`, with its own sign-in, so they
// can be the same Google account or different ones. What an employee may do is one row of `integration_grants`
// per service:
//   level  "read" or "write" (write: may also draft an email, an event or a spreadsheet change, which a person approves; Drive is read only)
//   scope  Gmail: { gmailQuery? }   Drive: { driveFolderId?, driveFolderName? } (Drive reads nothing until a folder is chosen)
//          Sheets: { sheetId?, sheetTitle? } (nothing until a spreadsheet is chosen)
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { CALENDAR_SCOPES } from "../integrations/calendar.js";
import { DRIVE_SCOPES } from "../integrations/drive.js";
import type { Vault } from "../utils/vault.js";
import { SHEETS_SCOPES } from "../integrations/sheets.js";
import type { Tx } from "../tools/types.js";

const { integrationGrants: grants, integrations } = schema;

export const GOOGLE_SERVICES = ["gmail", "calendar", "drive", "sheets"] as const;
export type GoogleService = (typeof GOOGLE_SERVICES)[number];
export const isGoogleService = (value: string): value is GoogleService => (GOOGLE_SERVICES as readonly string[]).includes(value);
export const GOOGLE_NAMES: Record<GoogleService, string> = { gmail: "Gmail", calendar: "Google Calendar", drive: "Google Drive", sheets: "Google Sheets" };
/** What each service's own sign-in asks Google for: only what that service needs. */
export const GOOGLE_SCOPES: Record<GoogleService, string[]> = {
  gmail: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send"],
  calendar: CALENDAR_SCOPES,
  drive: DRIVE_SCOPES,
  sheets: SHEETS_SCOPES,
};
/** What a stored refresh token is bound to: it cannot be moved to another project or service. */
export const sealedFor = (projectId: string, service: GoogleService) => `hub-${service}:${projectId}`;
export const DEFAULT_GMAIL_QUERY = "in:inbox newer_than:7d";

export interface GoogleScope {
  gmailQuery?: string;
  driveFolderId?: string;
  driveFolderName?: string;
  sheetId?: string;
  sheetTitle?: string;
}

/** The employee's grant for a service and the account connected for it, or undefined when either is missing. */
async function grantFor(tx: Tx, orgId: string, employeeId: string, service: GoogleService) {
  const [grant] = await tx.select({ level: grants.level, projectId: grants.projectId, scope: grants.scope }).from(grants)
    .where(and(eq(grants.employeeId, employeeId), eq(grants.provider, service), eq(grants.organizationId, orgId)));
  if (!grant) return undefined;
  const [account] = await tx.select({ email: integrations.accountLabel, status: integrations.status }).from(integrations)
    .where(and(eq(integrations.projectId, grant.projectId), eq(integrations.provider, service), eq(integrations.organizationId, orgId)));
  if (!account || account.status !== "connected") return undefined;
  return { level: grant.level, projectId: grant.projectId, email: account.email, scope: grant.scope as GoogleScope };
}

/** The Gmail account and search this employee may use, and what it may do ("send" means it may draft emails). */
export async function employeeGmail(tx: Tx, orgId: string, employeeId: string) {
  const found = await grantFor(tx, orgId, employeeId, "gmail");
  return found && { level: found.level === "write" ? ("send" as const) : ("read" as const), projectId: found.projectId, email: found.email, readQuery: found.scope.gmailQuery || DEFAULT_GMAIL_QUERY };
}

/** The Calendar or Drive this employee may use. Drive is read only; its folder is empty until an admin chooses one. */
export async function employeeGoogle(tx: Tx, orgId: string, employeeId: string, service: "calendar" | "drive") {
  const found = await grantFor(tx, orgId, employeeId, service);
  return found && {
    level: service === "calendar" ? found.level : ("read" as const), projectId: found.projectId, email: found.email,
    folderId: found.scope.driveFolderId ?? null, folderName: found.scope.driveFolderName ?? null,
  };
}

/** The spreadsheet this employee may use; undefined until an admin chooses one. */
export async function employeeSheet(tx: Tx, orgId: string, employeeId: string) {
  const found = await grantFor(tx, orgId, employeeId, "sheets");
  return found?.scope.sheetId ? { level: found.level, projectId: found.projectId, spreadsheetId: found.scope.sheetId, title: found.scope.sheetTitle ?? "Spreadsheet" } : undefined;
}

/** Whether the project has this Google service connected (the account is given by an admin on Integration Tools). */
export async function projectGoogleConnected(tx: Tx, orgId: string, projectId: string, service: GoogleService) {
  const [account] = await tx.select({ status: integrations.status }).from(integrations)
    .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, service), eq(integrations.organizationId, orgId)));
  return account?.status === "connected";
}

/** The refresh token of the project's own account for a service, for what a person does in the app (no employee grant is involved). */
export async function projectGoogleToken(tx: Tx, vault: Vault, orgId: string, projectId: string, service: GoogleService) {
  const [row] = await tx.select({ sealed: integrations.credentialEncrypted, status: integrations.status }).from(integrations)
    .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, service), eq(integrations.organizationId, orgId)));
  if (!row || row.status !== "connected") return undefined;
  try {
    return vault.open(row.sealed, sealedFor(projectId, service));
  } catch {
    return undefined;
  }
}

/** The refresh token of a service's account, opened only when it is needed. Only for an employee who has a grant. */
export async function googleRefreshToken(tx: Tx, vault: Vault, orgId: string, employeeId: string, service: GoogleService) {
  const found = await grantFor(tx, orgId, employeeId, service);
  if (!found) return undefined;
  const [row] = await tx.select({ sealed: integrations.credentialEncrypted }).from(integrations)
    .where(and(eq(integrations.projectId, found.projectId), eq(integrations.provider, service), eq(integrations.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(found.projectId, service));
  } catch {
    return undefined;
  }
}
