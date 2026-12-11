// Integration Tools: what each project has connected, and what each employee may do with it
// (docs/architecture/integration-hub.md). Connecting a service stays with that service's module until it moves here;
// this file owns the catalog view and the per-employee access (off, read, write).
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { z } from "zod";
import { folderIdFrom, type Drive } from "../integrations/drive.js";
import { spreadsheetIdFrom, type Sheets } from "../integrations/sheets.js";
import { GoogleError, type Google } from "../integrations/google-api.js";
import { type Vault } from "../utils/vault.js";
import { type createState } from "../utils/state.js";
import { sendError } from "../utils/http.js";
import { GOOGLE_NAMES, GOOGLE_SCOPES, isGoogleService, sealedFor, type GoogleService } from "../models/google-connections.model.js";
import { allowedCapabilities, catalog, providerInfo, type Provider } from "../integrations/catalog.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { recordInOrg } from "../models/org-log.model.js";
import { findProject, selectConnections, selectGrants, findEmployee, findConnection, findGrant, upsertGrant, deleteGrant, selectCredential, setConnectionStatus, deleteConnection, findSharedAccount, findMemberRole, findOrganizationStatus, upsertConnection } from "../models/integrations.model.js";

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const grantBody = z.object({ level: z.enum(["read", "write"]), scope: z.record(z.string(), z.unknown()).default({}) }).strict();

/** What an admin may limit for each Google service. */
const googleScopes = {
  gmail: z.strictObject({ gmailQuery: z.string().trim().max(200).optional() }),
  calendar: z.strictObject({}),
  /** A link or id of a Drive folder; an empty text removes the folder. */
  drive: z.strictObject({ driveFolder: z.string().trim().max(500).optional() }),
  /** A link or id of a spreadsheet; an empty text removes it. */
  sheets: z.strictObject({ sheetLink: z.string().trim().max(500).optional() }),
};

export function integrationController(db: Db, vault?: Vault, google?: Google, drive?: Drive, state?: ReturnType<typeof createState>, urls?: { callback: string; web: string }, sheets?: Sheets) {
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  const listIntegrations = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => ({
      connected: await selectConnections(tx, orgId, projectId),
      access: await selectGrants(tx, orgId, projectId),
    }));
    res.json({
      providers: catalog.map((p) => ({
        id: p.id, name: p.name, connect: p.connect, available: p.available, scopeFields: p.scopeFields, capabilities: p.capabilities,
        connection: found.connected.find((c) => c.provider === p.id) ?? null,
      })),
      access: found.access,
    });
  };

  const setAccess = async (req: Request, res: Response) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    const input = parse(res, grantBody, req.body);
    if (!input) return;
    const info = providerInfo(provider);
    if (!info) return sendError(res, 404, "not_found", "Unknown service");
    if (!isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    // The other services set access through their own routes, which also check the repository, channels and so on.
    if (!isGoogleService(provider)) return sendError(res, 400, "validation_failed", `Set access to ${info.name} in its own settings`);
    let scope: Record<string, unknown> = input.scope;
    let folder: { id: string; name: string } | null | undefined;
    let spreadsheet: { id: string; title: string } | null | undefined;
    // Limits change a little at a time: what is not sent stays. A folder or spreadsheet is checked with Google first.
    if (provider === "drive" && input.level === "write") return sendError(res, 400, "validation_failed", "Google Drive is read only for now");
    const parsed = googleScopes[provider].safeParse(input.scope);
    if (!parsed.success) return sendError(res, 400, "validation_failed", `Unknown or invalid limit for ${info.name}`);
    const { driveFolder, sheetLink, ...rest } = parsed.data as { gmailQuery?: string; driveFolder?: string; sheetLink?: string };
    scope = rest;
    if (sheetLink !== undefined) {
      if (sheetLink === "") spreadsheet = null;
      else {
        const id = spreadsheetIdFrom(sheetLink);
        if (!id) return sendError(res, 400, "validation_failed", "Paste the link of a Google spreadsheet");
        const refresh = vault && google && sheets ? await openToken(orgId, projectId, "sheets") : undefined;
        if (!refresh) return sendError(res, 409, "not_connected", "Google Sheets is not connected to this project");
        try {
          spreadsheet = await sheets!.info(await google!.accessToken(refresh), id);
        } catch (error) {
          if (!(error instanceof GoogleError)) throw error;
          return sendError(res, 502, "google_failed", error.message);
        }
      }
    }
    if (driveFolder !== undefined) {
      if (driveFolder === "") folder = null;
      else {
        const id = folderIdFrom(driveFolder);
        if (!id) return sendError(res, 400, "validation_failed", "Paste the link of a Drive folder");
        const refresh = vault && google && drive ? await openToken(orgId, projectId, "drive") : undefined;
        if (!refresh) return sendError(res, 409, "not_connected", "Google Drive is not connected to this project");
        try {
          folder = await drive!.folder(await google!.accessToken(refresh), id);
        } catch (error) {
          if (!(error instanceof GoogleError)) throw error;
          return sendError(res, 502, "google_failed", error.message);
        }
      }
    }
    const result = await withOrg(db, orgId, async (tx) => {
      const [employee] = await findEmployee(tx, orgId, projectId, employeeId);
      if (!employee) return "no_employee" as const;
      const [connection] = await findConnection(tx, orgId, projectId, provider as Provider);
      if (!connection) return "not_connected" as const;
      const [existing] = await findGrant(tx, orgId, employeeId, provider);
      scope = { ...(existing?.scope ?? {}), ...scope };
      if (folder === null) { delete scope.driveFolderId; delete scope.driveFolderName; }
      else if (folder) { scope.driveFolderId = folder.id; scope.driveFolderName = folder.name; }
      if (spreadsheet === null) { delete scope.sheetId; delete scope.sheetTitle; }
      else if (spreadsheet) { scope.sheetId = spreadsheet.id; scope.sheetTitle = spreadsheet.title; }
      if (scope.gmailQuery === "") delete scope.gmailQuery;
      const values = { level: input.level, scope };
      await upsertGrant(tx, orgId, projectId, employeeId, provider as Provider, values);
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_set", targetType: "project", targetId: projectId, details: { provider, employeeId, level: input.level } });
      return "ok" as const;
    });
    if (result === "no_employee") return sendError(res, 404, "not_found", "Employee not found");
    if (result === "not_connected") return sendError(res, 409, "not_connected", `${info.name} is not connected to this project`);
    res.json({ employeeId, provider, level: input.level, scope, capabilities: allowedCapabilities(provider as Provider, input.level).map((c) => c.id) });
  };

  const removeAccess = async (req: Request, res: Response) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    if (!providerInfo(provider) || !isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    await withOrg(db, orgId, async (tx) => {
      await deleteGrant(tx, orgId, projectId, employeeId, provider as Provider);
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_removed", targetType: "project", targetId: projectId, details: { provider, employeeId } });
    });
    res.status(204).end();
  };

  const googleReady = async () => !!vault && !!google && !!state && !!urls && (await google.configured());

  async function openToken(orgId: string, projectId: string, service: GoogleService) {
    const [row] = await withOrg(db, orgId, (tx) => selectCredential(tx, orgId, projectId, service));
    if (!row || !vault) return undefined;
    try {
      return vault.open(row.sealed, sealedFor(projectId, service));
    } catch {
      return undefined;
    }
  }

  const forService = (service: GoogleService) => {
    const name = GOOGLE_NAMES[service];

    const authorize = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      if (!(await googleReady())) return sendError(res, 503, "not_configured", "Google sign-in is not set up on this server. A super admin sets it up on the admin page");
      res.json({ url: await google!.authorizeUrl(state!.make({ userId: res.locals.user.id, orgId, projectId, service }), urls!.callback, GOOGLE_SCOPES[service]) });
    };

    const checkConnection = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      if (!vault || !google) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
      const refresh = await openToken(orgId, projectId, service);
      if (!refresh) return sendError(res, 409, "not_connected", `${name} is not connected to this project`);
      const outcome = await google.accessToken(refresh).then(() => ({ ok: true, message: "Google accepts the connection.", revoked: false }), (error: unknown) => {
        if (!(error instanceof GoogleError)) throw error;
        return { ok: false, message: error.message, revoked: error.code === "invalid_grant" };
      });
      await withOrg(db, orgId, (tx) => setConnectionStatus(tx, orgId, projectId, service, outcome.revoked, outcome.ok));
      res.json({ ok: outcome.ok, message: outcome.message });
    };

    const disconnect = async (req: Request, res: Response) => {
      const { orgId, projectId } = req.params as { orgId: string; projectId: string };
      if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
      const refresh = vault && google ? await openToken(orgId, projectId, service) : undefined;
      const shared = await withOrg(db, orgId, async (tx) => {
        const [gone] = await deleteConnection(tx, orgId, projectId, service);
        await recordInOrg(tx, orgId, res.locals.user, { action: "integration.disconnected", targetType: "project", targetId: projectId, details: { provider: service } });
        if (!gone) return false;
        const others = await findSharedAccount(tx, orgId, gone.account);
        return others.length > 0;
      });
      // Cancelling at Google ends every permission this app has for that account, so it is done only when nothing else here uses it.
      if (refresh && !shared) await google!.revoke(refresh);
      res.status(204).end();
    };

    return { authorize, checkConnection, disconnect };
  };

  const googleCallback = async (req: Request, res: Response) => {
    const signed = state?.read(req.query.state);
    const service = signed?.service;
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls!.web}${projectId ? `/p/${projectId}/tools` : "/start"}?hub=${service ?? "google"}-${outcome}`);
    if (!signed || !service) return back(undefined, "invalid");
    const { userId, orgId, projectId } = signed;
    if (!(await googleReady()) || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => findMemberRole(tx, orgId, userId!));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(orgId, projectId))) return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => findOrganizationStatus(tx, orgId));
    if (org?.status !== "active") return back(projectId, "invalid");
    let connected: { refreshToken: string; email: string };
    try {
      const got = await google!.exchange(req.query.code, urls!.callback, GOOGLE_SCOPES[service]);
      connected = { refreshToken: got.refreshToken, email: await google!.email(got.accessToken) };
    } catch (error) {
      if (!(error instanceof GoogleError)) throw error;
      return back(projectId, error.code === "scopes" ? "scopes" : "error");
    }
    // Signing in again replaces the account; the employees' access stays.
    const values = { accountLabel: connected.email, credentialEncrypted: vault!.seal(connected.refreshToken, sealedFor(projectId, service)), scopes: GOOGLE_SCOPES[service], status: "connected" as const, checkedAt: new Date() };
    await withOrg(db, orgId, async (tx) => {
      await upsertConnection(tx, orgId, projectId, service, values);
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.connected", targetType: "project", targetId: projectId, details: { provider: service, account: connected.email } });
    });
    back(projectId, "connected");
  };

  return { listIntegrations, setAccess, removeAccess, forService, googleCallback };
}
