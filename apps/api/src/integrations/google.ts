// The project's Google account as the employees' Gmail, Calendar and Drive tools see it (docs/architecture/integration-hub.md).
// The account is one row of `integrations`; what an employee may do is one row of `integration_grants`:
//   level  "read" or "write" (write: may also draft an email or an event, which a person approves)
//   scope  { services?: ("gmail" | "calendar" | "drive")[], gmailQuery?: string, driveFolderId?: string, driveFolderName?: string }
// No `services` means all three; Drive still reads nothing until a folder is chosen.
import { schema } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { CALENDAR_SCOPES } from "../calendar.js";
import { DRIVE_SCOPES } from "../drive.js";
import type { Vault } from "../github.js";
import type { Tx } from "../tools/types.js";

const { integrationGrants: grants, integrations } = schema;

/** What one Google sign-in asks for: Gmail, Calendar and Drive for the project's account. Sheets is added with its tool. */
export const GOOGLE_SCOPES = ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.send", ...CALENDAR_SCOPES, ...DRIVE_SCOPES];
/** What a stored refresh token is bound to: it cannot be moved to another project. */
export const sealedFor = (projectId: string) => `hub-google:${projectId}`;
export const DEFAULT_GMAIL_QUERY = "in:inbox newer_than:7d";
export const GOOGLE_SERVICES = ["gmail", "calendar", "drive"] as const;
export type GoogleService = (typeof GOOGLE_SERVICES)[number];

export interface GoogleScope {
  services?: string[];
  gmailQuery?: string;
  driveFolderId?: string;
  driveFolderName?: string;
}

/** The employee's grant and the project's connected account, or undefined when either is missing or the service is off. */
async function grantFor(tx: Tx, orgId: string, employeeId: string, service: GoogleService) {
  const [grant] = await tx.select({ level: grants.level, projectId: grants.projectId, scope: grants.scope }).from(grants)
    .where(and(eq(grants.employeeId, employeeId), eq(grants.provider, "google"), eq(grants.organizationId, orgId)));
  if (!grant) return undefined;
  const scope = grant.scope as GoogleScope;
  if (scope.services && !scope.services.includes(service)) return undefined;
  const [account] = await tx.select({ email: integrations.accountLabel, status: integrations.status }).from(integrations)
    .where(and(eq(integrations.projectId, grant.projectId), eq(integrations.provider, "google"), eq(integrations.organizationId, orgId)));
  if (!account || account.status !== "connected") return undefined;
  return { level: grant.level, projectId: grant.projectId, email: account.email, scope };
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
    folderId: service === "drive" ? found.scope.driveFolderId ?? null : null, folderName: service === "drive" ? found.scope.driveFolderName ?? null : null,
  };
}

/** The refresh token of the project's account, opened only when it is needed. Only for an employee who has a grant. */
export async function googleRefreshToken(tx: Tx, vault: Vault, orgId: string, employeeId: string) {
  const [grant] = await tx.select({ projectId: grants.projectId }).from(grants)
    .where(and(eq(grants.employeeId, employeeId), eq(grants.provider, "google"), eq(grants.organizationId, orgId)));
  if (!grant) return undefined;
  const [row] = await tx.select({ sealed: integrations.credentialEncrypted }).from(integrations)
    .where(and(eq(integrations.projectId, grant.projectId), eq(integrations.provider, "google"), eq(integrations.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(grant.projectId));
  } catch {
    return undefined;
  }
}
