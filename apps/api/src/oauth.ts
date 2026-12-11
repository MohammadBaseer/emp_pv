// Sign in with a window instead of a pasted token, for Slack, Linear and Notion. Each service adds its two
// addresses and its way of trading the code for a token; the rest (signed state, who may come back, the
// redirect with the outcome) is the same as for Gmail and is here once.
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import type { Vault } from "./utils/vault.js";
import type { createState } from "./utils/state.js";
import { sendError } from "./utils/http.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { ActionError } from "./tools/types.js";

const { memberships, organizations, projects } = schema;

/** The id and secret of the app an admin of this server made with the service. */
export interface OAuthApp {
  clientId: string;
  clientSecret: string;
}

export interface OAuthFlow {
  /** Used in paths and in the `?<service>=` outcome the web page reads. */
  service: "slack" | "linear" | "notion";
  /** Without the app's id and secret (entered by a super admin) nothing is offered. */
  configured: () => Promise<boolean>;
  authorizeUrl: (state: string, redirectUri: string) => Promise<string>;
  /** Trades the code for the token to store. Throws the service's own error when refused. */
  exchange: (code: string, redirectUri: string) => Promise<string>;
}

/**
 * Adds `POST .../<service>/authorize` and `GET /<service>/callback` to a router.
 * `connect` stores the token the same way pasting it would.
 */
export function oauthRoutes(router: Router, db: Db, flow: OAuthFlow, options: {
  vault: Vault | undefined;
  state: ReturnType<typeof createState> | undefined;
  urls: { web: string; api: string };
  connect: (orgId: string, projectId: string, user: { id: string; email: string; name: string }, token: string) => Promise<void>;
}) {
  const { vault, state, urls, connect } = options;
  const { service } = flow;
  const callback = `${urls.api}/api/v1/${service}/callback`;
  const hasProject = async (orgId: string, projectId: string) =>
    (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;

  router.post(`/orgs/:orgId/projects/:projectId/${service}/authorize`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    if (!(await flow.configured()) || !vault || !state) return sendError(res, 503, "not_configured", "Sign-in is not set up for this service on this server");
    res.json({ url: await flow.authorizeUrl(state.make({ userId: res.locals.user.id, orgId, projectId }), callback) });
  });

  // The service sends the browser back here after the sign-in.
  router.get(`/${service}/callback`, async (req, res) => {
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?${service}=${outcome}`);
    const signed = state?.read(req.query.state);
    const { userId, orgId, projectId } = signed ?? {};
    if (!(await flow.configured()) || !vault || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => tx.select({ role: memberships.role }).from(memberships)
      .where(and(eq(memberships.organizationId, orgId), eq(memberships.userId, userId!))));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(orgId, projectId))) return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => tx.select({ status: organizations.status }).from(organizations).where(eq(organizations.id, orgId)));
    if (org?.status !== "active") return back(projectId, "invalid");
    try {
      await connect(orgId, projectId, res.locals.user, await flow.exchange(req.query.code, callback));
    } catch (error) {
      if (!(error instanceof ActionError)) throw error;
      return back(projectId, "error");
    }
    back(projectId, "connected");
  });
}

/** A form post to a token address, answered with JSON. */
export async function postForm(fetcher: typeof fetch, url: string, values: Record<string, string>, headers: Record<string, string> = {}) {
  const res = await fetcher(url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(values).toString(),
    signal: AbortSignal.timeout(20_000),
    redirect: "error",
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}
