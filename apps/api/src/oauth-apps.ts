// The server's own apps with Google, Slack, Linear and Notion: an id and a secret that a super admin enters once on
// the admin page (stored encrypted, never shown again). Customers then sign in through them; their own tokens are
// kept per project (per employee for Gmail). Nothing is read from environment variables.
import { schema } from "@uswah/db";
import { eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import type { Vault } from "./utils/vault.js";
import { sendError } from "./utils/http.js";
import type { OAuthApp } from "./config/oauth.js";
import { parse } from "./utils/validate.js";
import { type Db } from "./utils/db.js";
import { record, type Platform } from "./services/platform.service.js";

const { oauthApps: stored } = schema;

export const OAUTH_SERVICES = ["google", "slack", "linear", "notion"] as const;
export type OAuthService = (typeof OAUTH_SERVICES)[number];
export type AppLookup = () => Promise<OAuthApp | undefined>;

/** What a stored secret is bound to: one service's secret cannot be used as another's. */
const sealedFor = (service: OAuthService) => `oauth-app:${service}`;

const LABELS: Record<OAuthService, string> = { google: "Google (Gmail)", slack: "Slack", linear: "Linear", notion: "Notion" };
/** The path of each service's callback, which the admin must register with the service. */
const CALLBACKS: Record<OAuthService, string> = { google: "google", slack: "slack", linear: "linear", notion: "notion" };

/** `fixed` is for tests: it is used instead of the database. */
export function createOAuthApps(db: Db, vault: Vault | undefined, fixed: Partial<Record<OAuthService, OAuthApp>> = {}) {
  const get = async (service: OAuthService): Promise<OAuthApp | undefined> => {
    if (fixed[service]) return fixed[service];
    if (!vault) return undefined;
    const [row] = await db.select().from(stored).where(eq(stored.service, service));
    if (!row) return undefined;
    try {
      return { clientId: row.clientId, clientSecret: vault.open(row.clientSecretEncrypted, sealedFor(service)) };
    } catch {
      // The server secret changed, so the app has to be entered again.
      console.warn(`WARNING: the saved ${service} app can no longer be read; enter it again`);
      return undefined;
    }
  };
  return { get, lookup: (service: OAuthService): AppLookup => () => get(service) };
}
export type OAuthApps = ReturnType<typeof createOAuthApps>;

const body = z.strictObject({ clientId: z.string().trim().min(1).max(300), clientSecret: z.string().trim().min(1).max(500) });
const isService = (value: string): value is OAuthService => (OAUTH_SERVICES as readonly string[]).includes(value);

export function oauthAppRoutes(db: Db, vault: Vault | undefined, platform: Platform, apps: OAuthApps, webOrigin: string, onGoogleChanged?: () => Promise<void>) {
  const router = Router();

  // Every platform admin sees which apps are set up (the id, never the secret) and the address to register.
  router.get("/admin/oauth-apps", async (_req, res) => {
    if (!(await platform.roleOf(res.locals.user))) return sendError(res, 404, "not_found", "Route not found");
    const rows = await db.select({ service: stored.service, clientId: stored.clientId }).from(stored);
    res.json({
      available: !!vault,
      data: OAUTH_SERVICES.map((service) => ({
        service, label: LABELS[service], clientId: rows.find((r) => r.service === service)?.clientId ?? null,
        redirect: `${webOrigin}/api/v1/${CALLBACKS[service]}/callback`,
        // Google also signs people in to Uswah itself, through another address.
        ...(service === "google" ? { alsoRedirect: `${webOrigin}/api/auth/callback/google` } : {}),
      })),
    });
  });

  router.put("/admin/oauth-apps/:service", async (req, res) => {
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
      await tx.insert(stored).values({ service, ...values }).onConflictDoUpdate({ target: stored.service, set: values });
      await record(tx, res.locals.user, { action: "oauth_app.saved", targetType: "oauth_app", details: { service } });
    });
    if (service === "google") await onGoogleChanged?.();
    res.json({ service, clientId: input.clientId });
  });

  // Forgets the app. Nobody can sign in through it until it is entered again; saved connections keep working
  // until their tokens expire (Gmail needs the app's secret to renew its access).
  router.delete("/admin/oauth-apps/:service", async (req, res) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return sendError(res, 404, "not_found", "Route not found");
    if (role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    const service = String(req.params.service);
    if (!isService(service)) return sendError(res, 404, "not_found", "Unknown service");
    await db.transaction(async (tx) => {
      await tx.delete(stored).where(eq(stored.service, service));
      await record(tx, res.locals.user, { action: "oauth_app.removed", targetType: "oauth_app", details: { service } });
    });
    if (service === "google") await onGoogleChanged?.();
    res.status(204).end();
  });

  return router;
}
