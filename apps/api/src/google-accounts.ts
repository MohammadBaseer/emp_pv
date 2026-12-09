// An employee's own Google account for Calendar or Drive: an admin signs in with Google for that employee, using the
// same server app as Gmail (entered by a super admin, see oauth-apps.ts). Only the long-lived refresh token is kept,
// encrypted and tied to that employee and service. A calendar's level says whether the employee may also draft events;
// a drive's folder is the only place the employee may read.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { CALENDAR_SCOPES } from "./calendar.js";
import { DRIVE_SCOPES, folderIdFrom, type Drive } from "./drive.js";
import { GoogleError, type Google } from "./google-api.js";
import type { Vault } from "./github.js";
import type { createState } from "./github-app.js";
import { sendError } from "./http.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";
import type { Tx } from "./tools/types.js";

const { aiEmployees, googleConnections: connections, memberships, organizations, projects } = schema;

export type GoogleService = "calendar" | "drive";
const SERVICES: Record<GoogleService, { scopes: string[]; label: string }> = {
  calendar: { scopes: CALENDAR_SCOPES, label: "Calendar" },
  drive: { scopes: DRIVE_SCOPES, label: "Drive" },
};

/** What a stored token is bound to: it cannot be moved to another employee or service. */
export const sealedFor = (service: GoogleService, employeeId: string) => `google-${service}:${employeeId}`;

/** The account and settings this employee has for a service; undefined unless it is connected. */
export async function employeeGoogle(tx: Tx, orgId: string, employeeId: string, service: GoogleService) {
  const [row] = await tx.select({
    level: connections.level, projectId: connections.projectId, status: connections.status, email: connections.email,
    folderId: connections.folderId, folderName: connections.folderName,
  }).from(connections).where(and(eq(connections.employeeId, employeeId), eq(connections.service, service), eq(connections.organizationId, orgId)));
  return row && row.status === "connected" ? row : undefined;
}

/** The refresh token of an employee's account, opened only when it is needed. */
export async function googleRefreshToken(tx: Tx, vault: Vault, orgId: string, employeeId: string, service: GoogleService) {
  const [row] = await tx.select({ sealed: connections.refreshTokenEncrypted }).from(connections)
    .where(and(eq(connections.employeeId, employeeId), eq(connections.service, service), eq(connections.organizationId, orgId)));
  if (!row) return undefined;
  try {
    return vault.open(row.sealed, sealedFor(service, employeeId));
  } catch {
    return undefined;
  }
}

const updateBody = z.strictObject({ level: z.enum(["read", "write"]).optional(), folder: z.string().trim().min(1).max(500).optional() })
  .refine((v) => v.level !== undefined || v.folder !== undefined, "Nothing to change");
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

export function googleAccountRoutes(db: Db, vault: Vault | undefined, google: Google, drive: Drive, state: ReturnType<typeof createState> | undefined, urls: { callback: string; web: string }) {
  const router = Router();
  const project = "/orgs/:orgId/projects/:projectId";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;
  /** The employee must belong to this project and not be fired. */
  const employeeIn = async (orgId: string, projectId: string, employeeId: string) => {
    if (!isId(employeeId) || !(await hasProject(orgId, projectId))) return undefined;
    const [found] = await withOrg(db, orgId, (tx) => tx.select({ status: aiEmployees.status }).from(aiEmployees)
      .where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.organizationId, orgId), eq(aiEmployees.projectId, projectId))));
    return found;
  };
  const own = (orgId: string, employeeId: string, service: GoogleService) =>
    and(eq(connections.employeeId, employeeId), eq(connections.service, service), eq(connections.organizationId, orgId));
  /** Answers with Google's reason when Google refuses; anything else is a bug. */
  const asked = async <T>(res: Parameters<typeof sendError>[0], work: Promise<T>) => {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      sendError(res, 502, "google_failed", error.message);
      return undefined;
    }
  };

  // Everyone in the project sees which employees have an account and what they may do, never a token.
  router.get(`${project}/google-accounts`, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const accounts = await withOrg(db, orgId, (tx) => tx.select({
      employeeId: connections.employeeId, service: connections.service, email: connections.email, level: connections.level,
      folderId: connections.folderId, folderName: connections.folderName, status: connections.status, checkedAt: connections.checkedAt, connectedAt: connections.createdAt,
    }).from(connections).where(and(eq(connections.projectId, projectId), eq(connections.organizationId, orgId))));
    res.json({ accounts, available: !!vault && !!state && (await google.configured()) });
  });

  for (const service of ["calendar", "drive"] as const) {
    const one = `${project}/employees/:employeeId/${service}`;
    const { scopes, label } = SERVICES[service];

    // Where to send the admin to sign in with Google, for one employee.
    router.post(`${one}/authorize`, requireRole(db, "admin"), async (req, res) => {
      const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
      const employee = await employeeIn(orgId, projectId, employeeId);
      if (!employee) return sendError(res, 404, "not_found", "Employee not found");
      if (employee.status === "fired") return sendError(res, 409, "conflict", "This employee has been fired");
      if (!(await google.configured()) || !vault || !state) return sendError(res, 503, "not_configured", "Google sign-in is not set up on this server. A super admin sets it up on the admin page");
      res.json({ url: await google.authorizeUrl(state.make({ userId: res.locals.user.id, orgId, projectId, employeeId, service }), urls.callback, scopes) });
    });

    // What the employee may do (calendar) or read (drive).
    router.put(one, requireRole(db, "admin"), async (req, res) => {
      const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
      const input = parse(res, updateBody, req.body);
      if (!input) return;
      if (!vault || !(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
      if (service === "drive" && input.level === "write") return sendError(res, 400, "validation_failed", "Drive is read only");
      if (service === "calendar" && input.folder !== undefined) return sendError(res, 400, "validation_failed", "A calendar has no folder");
      const refresh = await withOrg(db, orgId, (tx) => googleRefreshToken(tx, vault, orgId, employeeId, service));
      if (!refresh) return sendError(res, 409, "conflict", `Connect this employee's ${label} first`);
      const set: Partial<typeof connections.$inferInsert> = {};
      if (input.level) set.level = input.level;
      if (input.folder !== undefined) {
        const id = folderIdFrom(input.folder);
        if (!id) return sendError(res, 400, "validation_failed", "Paste the link of a Drive folder");
        // The folder must exist and be one this account can open.
        const found = await asked(res, google.accessToken(refresh).then((token) => drive.folder(token, id)));
        if (!found) return;
        set.folderId = found.id;
        set.folderName = found.name;
      }
      const updated = await withOrg(db, orgId, (tx) => tx.update(connections).set(set).where(own(orgId, employeeId, service))
        .returning({ level: connections.level, folderId: connections.folderId, folderName: connections.folderName }));
      res.json({ employeeId, service, ...updated[0] });
    });

    // Asks Google whether the connection still works.
    router.post(`${one}/check`, requireRole(db, "admin"), async (req, res) => {
      const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
      if (!vault || !(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
      const refresh = await withOrg(db, orgId, (tx) => googleRefreshToken(tx, vault, orgId, employeeId, service));
      if (!refresh) return sendError(res, 409, "conflict", `Connect this employee's ${label} first`);
      const outcome = await google.accessToken(refresh).then(() => ({ ok: true, message: "Google accepts the connection.", revoked: false }), (error: unknown) => {
        if (!(error instanceof GoogleError)) throw error;
        return { ok: false, message: error.message, revoked: error.code === "invalid_grant" };
      });
      await withOrg(db, orgId, (tx) => tx.update(connections)
        .set({ status: outcome.revoked ? "revoked" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) }).where(own(orgId, employeeId, service)));
      res.json({ ok: outcome.ok, message: outcome.message });
    });

    // Forgets the account and tells Google to cancel the connection.
    router.delete(one, requireRole(db, "admin"), async (req, res) => {
      const { orgId, projectId, employeeId } = req.params as { orgId: string; projectId: string; employeeId: string };
      if (!(await employeeIn(orgId, projectId, employeeId))) return sendError(res, 404, "not_found", "Employee not found");
      const refresh = vault ? await withOrg(db, orgId, (tx) => googleRefreshToken(tx, vault, orgId, employeeId, service)) : undefined;
      await withOrg(db, orgId, async (tx) => {
        await tx.delete(connections).where(own(orgId, employeeId, service));
        await recordInOrg(tx, orgId, res.locals.user, { action: `${service}.disconnected`, targetType: "project", targetId: projectId, details: { employeeId } });
      });
      if (refresh) await google.revoke(refresh);
      res.status(204).end();
    });
  }

  // Google sends the browser back to one address for every tool; the signed state says which one this is.
  router.get("/google/callback", async (req, res, next) => {
    const signed = state?.read(req.query.state);
    const service = signed?.service;
    // A Gmail sign-in carries no service: the Gmail routes answer it.
    if (!service || service === "hub") return next(); // "hub": integrations.ts answers it
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?${service}=${outcome}`);
    const { userId, orgId, projectId, employeeId } = signed;
    if (!(await google.configured()) || !vault || !orgId || !projectId || !employeeId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId!))));
    const employee = await employeeIn(orgId, projectId, employeeId);
    if (!membership || !["admin", "owner"].includes(membership.role) || !employee || employee.status === "fired") return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, orgId)));
    if (org?.status !== "active") return back(projectId, "invalid");
    let connected: { refreshToken: string; email: string };
    try {
      const got = await google.exchange(req.query.code, urls.callback, SERVICES[service].scopes);
      connected = { refreshToken: got.refreshToken, email: await google.email(got.accessToken) };
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      return back(projectId, error.code === "scopes" ? "scopes" : "error");
    }
    // Signing in again replaces the account but keeps the level and the folder.
    const values = { email: connected.email, refreshTokenEncrypted: vault.seal(connected.refreshToken, sealedFor(service, employeeId)), status: "connected", checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(connections).values({ employeeId, service, projectId, organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: [connections.employeeId, connections.service], set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: `${service}.connected`, targetType: "project", targetId: projectId, details: { email: connected.email, employeeId } });
    });
    back(projectId, "connected");
  });

  return router;
}
