// The server's own apps with Google, Slack, Linear and Notion: an id and a secret that a super admin enters once on
// the admin page (stored encrypted, never shown again). Customers then sign in through them; their own tokens are
// kept per project (per employee for Gmail). Nothing is read from environment variables.
import { type Request, type Response } from "express";
import { z } from "zod";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { record, type Platform } from "../services/platform.service.js";
import { selectApps, upsertApp, deleteAppFor } from "../models/oauth-apps.model.js";
import { OAUTH_SERVICES, OAuthService, sealedFor } from "../config/oauth-apps.js";

const LABELS: Record<OAuthService, string> = { google: "Google (Gmail)", slack: "Slack", linear: "Linear", notion: "Notion" };

/** The path of each service's callback, which the admin must register with the service. */
const CALLBACKS: Record<OAuthService, string> = { google: "google", slack: "slack", linear: "linear", notion: "notion" };

const body = z.strictObject({ clientId: z.string().trim().min(1).max(300), clientSecret: z.string().trim().min(1).max(500) });

const isService = (value: string): value is OAuthService => (OAUTH_SERVICES as readonly string[]).includes(value);

export function oauthAppController(db: Db, vault: Vault | undefined, platform: Platform, webOrigin: string, onGoogleChanged?: () => Promise<void>) {
  const listApps = async (_req: Request, res: Response) => {
    if (!(await platform.roleOf(res.locals.user))) return sendError(res, 404, "not_found", "Route not found");
    const rows = await selectApps(db);
    res.json({
      available: !!vault,
      data: OAUTH_SERVICES.map((service) => ({
        service, label: LABELS[service], clientId: rows.find((r) => r.service === service)?.clientId ?? null,
        redirect: `${webOrigin}/api/v1/${CALLBACKS[service]}/callback`,
        // Google also signs people in to Uswah itself, through another address.
        ...(service === "google" ? { alsoRedirect: `${webOrigin}/api/auth/callback/google` } : {}),
      })),
    });
  };

  const saveApp = async (req: Request, res: Response) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    if (role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    const service = String(req.params.service);
    if (!isService(service)) return sendError(res, 404, "not_found", "Unknown service");
    const input = parse(res, body, req.body);
    if (!input) return;
    if (!vault) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    const values = { clientId: input.clientId, clientSecretEncrypted: vault.seal(input.clientSecret, sealedFor(service)) };
    await db.transaction(async (tx) => {
      await upsertApp(tx, service, values);
      await record(tx, res.locals.user, { action: "oauth_app.saved", targetType: "oauth_app", details: { service } });
    });
    if (service === "google") await onGoogleChanged?.();
    res.json({ service, clientId: input.clientId });
  };

  const removeApp = async (req: Request, res: Response) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    if (role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    const service = String(req.params.service);
    if (!isService(service)) return sendError(res, 404, "not_found", "Unknown service");
    await db.transaction(async (tx) => {
      await deleteAppFor(tx, service);
      await record(tx, res.locals.user, { action: "oauth_app.removed", targetType: "oauth_app", details: { service } });
    });
    if (service === "google") await onGoogleChanged?.();
    res.status(204).end();
  };

  return { listApps, saveApp, removeApp };
}
