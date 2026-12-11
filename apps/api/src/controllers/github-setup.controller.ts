// Creating the server's GitHub App without copying any keys: GitHub's "app manifest" flow. A platform
// admin confirms on github.com, GitHub hands the keys back to the API, and they are stored encrypted.
// https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest
import { randomBytes } from "node:crypto";
import { type Response, type Request } from "express";
import { z } from "zod";
import { type createState } from "../utils/state.js";
import { type Vault } from "../utils/vault.js";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { record, type Platform } from "../services/platform.service.js";
import { saveApp, deleteApp } from "../models/github-setup.model.js";
import { AppProvider, sealedAs } from "../services/github-setup.service.js";

const request = z.strictObject({
  /** A GitHub organization that should own the app; otherwise the signed-in GitHub account does. */
  organization: z.string().trim().regex(/^[A-Za-z0-9-]{1,39}$/, "Use the organization's GitHub name").optional(),
  /** Only decides which page the browser returns to. */
  projectId: z.uuid().optional(),
});

const created = z.object({ id: z.number(), slug: z.string().min(1), client_id: z.string().min(1), client_secret: z.string().min(1), pem: z.string().min(1) });

export function githubSetupController(db: Db, options: {
  provider: AppProvider; vault?: Vault; state?: ReturnType<typeof createState>; fetcher?: typeof fetch; web: string; platform: Platform;
}) {
  const { provider, vault, state, fetcher = fetch, web, platform } = options;

  const allowed = async (res: Response) => !!(await platform.roleOf(res.locals.user));

  const hidden = (res: Response) => sendError(res, 404, "not_found", "Route not found");

  const startAppSetup = async (req: Request, res: Response) => {
    if (!(await allowed(res))) return hidden(res);
    const input = parse(res, request, req.body ?? {});
    if (!input) return;
    if (!vault || !state) return sendError(res, 503, "not_configured", "The server cannot store secrets. Set BETTER_AUTH_SECRET.");
    if (await provider()) return sendError(res, 409, "conflict", "GitHub is already set up");
    const signed = state.make({ userId: res.locals.user.id, projectId: input.projectId });
    const account = input.organization ? `organizations/${input.organization}/` : "";
    res.json({
      action: `https://github.com/${account}settings/apps/new?state=${encodeURIComponent(signed)}`,
      manifest: JSON.stringify({
        // App names are unique across all of GitHub.
        name: `Uswah ${randomBytes(3).toString("hex")}`,
        url: web,
        redirect_url: `${web}/api/v1/github/app-created`,
        callback_urls: [`${web}/api/v1/github/callback`],
        request_oauth_on_install: true,
        public: true,
        default_permissions: { issues: "write", metadata: "read", contents: "write", pull_requests: "write" },
      }),
    });
  };

  const appCreated = async (req: Request, res: Response) => {
    const from = state?.read(req.query.state);
    const back = (outcome: string) => res.redirect(`${web}${from?.projectId ? `/p/${from.projectId}/tools` : "/start"}?github=${outcome}`);
    const code = typeof req.query.code === "string" && /^[A-Za-z0-9_-]{1,200}$/.test(req.query.code) ? req.query.code : undefined;
    // A state made for connecting a project has an organization and does not count here.
    if (!vault || !from || from.orgId || from.userId !== res.locals.user.id || !(await allowed(res)) || !code) return back("invalid");
    const answer = await fetcher(`https://api.github.com/app-manifests/${code}/conversions`, {
      method: "POST",
      headers: { accept: "application/vnd.github+json", "user-agent": "uswah-app", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).then(async (r) => (r.ok ? await r.json() : null)).catch(() => null);
    const app = created.safeParse(answer);
    if (!app.success) return back("error");
    const values = {
      appId: String(app.data.id), slug: app.data.slug, clientId: app.data.client_id,
      clientSecretEncrypted: vault.seal(app.data.client_secret, sealedAs("client")),
      privateKeyEncrypted: vault.seal(app.data.pem, sealedAs("key")),
    };
    // Replaces keys that can no longer be read, for example after the server secret changed.
    await db.transaction(async (tx) => {
      await saveApp(tx, values);
      await record(tx, res.locals.user, { action: "github_app.created", targetType: "github_app", details: { slug: values.slug } });
    });
    back("app_ready");
  };

  const removeApp = async (_req: Request, res: Response) => {
    const role = await platform.roleOf(res.locals.user);
    if (!role) return hidden(res);
    if (role !== "super_admin") return sendError(res, 403, "forbidden", "Only a super admin can do this");
    await db.transaction(async (tx) => {
      await deleteApp(tx);
      await record(tx, res.locals.user, { action: "github_app.removed", targetType: "github_app" });
    });
    res.status(204).end();
  };

  return { startAppSetup, appCreated, removeApp };
}
