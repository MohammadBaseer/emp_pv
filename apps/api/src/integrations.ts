// Integration Tools: what each project has connected, and what each employee may do with it
// (docs/architecture/integration-hub.md). Connecting a service stays with that service's module until it moves here;
// this file owns the catalog view and the per-employee access (off, read, write).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { folderIdFrom, type Drive } from "./drive.js";
import { GoogleError, type Google } from "./google-api.js";
import type { Vault } from "./github.js";
import type { createState } from "./github-app.js";
import { sendError } from "./http.js";
import { GOOGLE_SCOPES, GOOGLE_SERVICES, sealedFor } from "./integrations/google.js";
import { allowedCapabilities, catalog, providerInfo, type Provider } from "./integrations/catalog.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";

const { aiEmployees, integrationGrants: grants, integrations, memberships, organizations, projects } = schema;

export { GOOGLE_SCOPES };
const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const grantBody = z.object({ level: z.enum(["read", "write"]), scope: z.record(z.string(), z.unknown()).default({}) }).strict();
const googleScope = z.strictObject({
  services: z.array(z.enum(GOOGLE_SERVICES)).max(3).optional(),
  gmailQuery: z.string().trim().max(200).optional(),
  /** A link or id of a Drive folder; an empty text removes the folder. */
  driveFolder: z.string().trim().max(500).optional(),
});

export function integrationRoutes(db: Db, vault?: Vault, google?: Google, drive?: Drive, state?: ReturnType<typeof createState>, urls?: { callback: string; web: string }) {
  const router = Router();
  const base = "/orgs/:orgId/projects/:projectId/integrations";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;

  // Everyone in the project sees what is connected and who may do what. Never a credential.
  router.get(base, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => ({
      connected: await tx.select({ provider: integrations.provider, accountLabel: integrations.accountLabel, status: integrations.status, scopes: integrations.scopes, checkedAt: integrations.checkedAt, createdAt: integrations.createdAt })
        .from(integrations).where(and(eq(integrations.projectId, projectId), eq(integrations.organizationId, orgId))),
      access: await tx.select({ employeeId: grants.employeeId, provider: grants.provider, level: grants.level, scope: grants.scope })
        .from(grants).where(and(eq(grants.projectId, projectId), eq(grants.organizationId, orgId))),
    }));
    res.json({
      providers: catalog.map((p) => ({
        id: p.id, name: p.name, connect: p.connect, available: p.available, scopeFields: p.scopeFields, capabilities: p.capabilities,
        connection: found.connected.find((c) => c.provider === p.id) ?? null,
      })),
      access: found.access,
    });
  });

  // Sets what one employee may do with a connected service. The service must be connected first.
  router.put(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    const input = parse(res, grantBody, req.body);
    if (!input) return;
    const info = providerInfo(provider);
    if (!info) return sendError(res, 404, "not_found", "Unknown service");
    if (!isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    let scope: Record<string, unknown> = input.scope;
    let folder: { id: string; name: string } | null | undefined;
    if (provider === "google") {
      // Google's limits change a little at a time: what is not sent stays. A Drive folder is checked with Google first.
      const parsed = googleScope.safeParse(input.scope);
      if (!parsed.success) return sendError(res, 400, "validation_failed", "Unknown or invalid limit for Google");
      const { driveFolder, ...rest } = parsed.data;
      scope = rest;
      if (driveFolder !== undefined) {
        if (driveFolder === "") folder = null;
        else {
          const id = folderIdFrom(driveFolder);
          if (!id) return sendError(res, 400, "validation_failed", "Paste the link of a Drive folder");
          const refresh = vault && google && drive ? await openGoogle(orgId, projectId) : undefined;
          if (!refresh) return sendError(res, 409, "not_connected", "Google is not connected to this project");
          try {
            folder = await drive!.folder(await google!.accessToken(refresh), id);
          } catch (error) {
            if (!(error instanceof GoogleError)) throw error;
            return sendError(res, 502, "google_failed", error.message);
          }
        }
      }
    } else {
      const allowedKeys = info.scopeFields.map((f) => f.key);
      const unknown = Object.keys(input.scope).filter((key) => !allowedKeys.includes(key));
      if (unknown.length) return sendError(res, 400, "validation_failed", `This service has no limit called ${unknown.join(", ")}`);
    }
    const result = await withOrg(db, orgId, async (tx) => {
      const [employee] = await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.projectId, projectId), eq(aiEmployees.organizationId, orgId)));
      if (!employee) return "no_employee" as const;
      const [connection] = await tx.select({ status: integrations.status }).from(integrations)
        .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, provider as Provider), eq(integrations.organizationId, orgId)));
      if (!connection) return "not_connected" as const;
      if (provider === "google") {
        const [existing] = await tx.select({ scope: grants.scope }).from(grants).where(and(eq(grants.employeeId, employeeId), eq(grants.provider, "google"), eq(grants.organizationId, orgId)));
        scope = { ...(existing?.scope ?? {}), ...scope };
        if (folder === null) { delete scope.driveFolderId; delete scope.driveFolderName; }
        else if (folder) { scope.driveFolderId = folder.id; scope.driveFolderName = folder.name; }
        if (scope.gmailQuery === "") delete scope.gmailQuery;
      }
      const values = { level: input.level, scope };
      await tx.insert(grants).values({ employeeId, provider: provider as Provider, organizationId: orgId, projectId, ...values })
        .onConflictDoUpdate({ target: [grants.employeeId, grants.provider], set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_set", targetType: "project", targetId: projectId, details: { provider, employeeId, level: input.level } });
      return "ok" as const;
    });
    if (result === "no_employee") return sendError(res, 404, "not_found", "Employee not found");
    if (result === "not_connected") return sendError(res, 409, "not_connected", `${info.name} is not connected to this project`);
    res.json({ employeeId, provider, level: input.level, scope, capabilities: allowedCapabilities(provider as Provider, input.level).map((c) => c.id) });
  });

  // Takes the access away (back to off).
  router.delete(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    if (!providerInfo(provider) || !isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(grants).where(and(eq(grants.employeeId, employeeId), eq(grants.provider, provider as Provider), eq(grants.projectId, projectId), eq(grants.organizationId, orgId)));
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_removed", targetType: "project", targetId: projectId, details: { provider, employeeId } });
    });
    res.status(204).end();
  });

  const googleReady = async () => !!vault && !!google && !!state && !!urls && (await google.configured());

  // Where to send the admin to sign in with the project's Google account (Gmail, Calendar and Drive in one go).
  router.post(`${base}/google/authorize`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    if (!(await googleReady())) return sendError(res, 503, "not_configured", "Google sign-in is not set up on this server. A super admin sets it up on the admin page");
    res.json({ url: await google!.authorizeUrl(state!.make({ userId: res.locals.user.id, orgId, projectId, service: "hub" }), urls!.callback, GOOGLE_SCOPES) });
  });

  // Asks Google whether the connection still works.
  router.post(`${base}/google/check`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    if (!vault || !google) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    const refresh = await openGoogle(orgId, projectId);
    if (!refresh) return sendError(res, 409, "not_connected", "Google is not connected to this project");
    const outcome = await google.accessToken(refresh).then(() => ({ ok: true, message: "Google accepts the connection.", revoked: false }), (error: unknown) => {
      if (!(error instanceof GoogleError)) throw error;
      return { ok: false, message: error.message, revoked: error.code === "invalid_grant" };
    });
    await withOrg(db, orgId, (tx) => tx.update(integrations).set({ status: outcome.revoked ? "needs_reconnect" : "connected", ...(outcome.ok ? { checkedAt: new Date() } : {}) })
      .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, "google"), eq(integrations.organizationId, orgId))));
    res.json({ ok: outcome.ok, message: outcome.message });
  });

  // Forgets the account, takes every employee's access with it, and tells Google to cancel the connection.
  router.delete(`${base}/google`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const refresh = vault && google ? await openGoogle(orgId, projectId) : undefined;
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(integrations).where(and(eq(integrations.projectId, projectId), eq(integrations.provider, "google"), eq(integrations.organizationId, orgId)));
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.disconnected", targetType: "project", targetId: projectId, details: { provider: "google" } });
    });
    if (refresh) await google!.revoke(refresh);
    res.status(204).end();
  });

  async function openGoogle(orgId: string, projectId: string) {
    const [row] = await withOrg(db, orgId, (tx) => tx.select({ sealed: integrations.credentialEncrypted }).from(integrations)
      .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, "google"), eq(integrations.organizationId, orgId))));
    if (!row || !vault) return undefined;
    try {
      return vault.open(row.sealed, sealedFor(projectId));
    } catch {
      return undefined;
    }
  }

  // Google sends the browser back to one address for every tool; the signed state says this one is the hub's.
  router.get("/google/callback", async (req, res) => {
    const signed = state?.read(req.query.state);
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls!.web}${projectId ? `/p/${projectId}/tools` : "/start"}?hub=google-${outcome}`);
    if (signed?.service !== "hub") return back(undefined, "invalid");
    const { userId, orgId, projectId } = signed;
    if (!(await googleReady()) || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => tx.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId!))));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(orgId, projectId))) return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, orgId)));
    if (org?.status !== "active") return back(projectId, "invalid");
    let connected: { refreshToken: string; email: string };
    try {
      const got = await google!.exchange(req.query.code, urls!.callback, GOOGLE_SCOPES);
      connected = { refreshToken: got.refreshToken, email: await google!.email(got.accessToken) };
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      return back(projectId, error.code === "scopes" ? "scopes" : "error");
    }
    // Signing in again replaces the account; the employees' access stays.
    const values = { accountLabel: connected.email, credentialEncrypted: vault!.seal(connected.refreshToken, sealedFor(projectId)), scopes: GOOGLE_SCOPES, status: "connected" as const, checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await tx.insert(integrations).values({ projectId, provider: "google", organizationId: orgId, ...values })
        .onConflictDoUpdate({ target: [integrations.projectId, integrations.provider], set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.connected", targetType: "project", targetId: projectId, details: { provider: "google", account: connected.email } });
    });
    back(projectId, "connected");
  });

  return router;
}
