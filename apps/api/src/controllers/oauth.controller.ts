// Sign in with a window instead of a pasted token, for Slack, Linear and Notion. Each service adds its two
// addresses and its way of trading the code for a token; the rest (signed state, who may come back, the
// redirect with the outcome) is the same as for Gmail and is here once.
import { withOrg } from "@uswah/db";
import { type Request, type Response } from "express";
import { type Vault } from "../utils/vault.js";
import { type createState } from "../utils/state.js";
import { sendError } from "../utils/http.js";
import { type Db } from "../utils/db.js";
import { ActionError } from "../tools/types.js";
import { OAuthFlow } from "../config/oauth.js";
import { findProject, findMemberRole, findOrganizationStatus } from "../models/oauth.model.js";

export function oauthController(db: Db, flow: OAuthFlow, options: {
  vault: Vault | undefined;
  state: ReturnType<typeof createState> | undefined;
  urls: { web: string; api: string };
  connect: (orgId: string, projectId: string, user: { id: string; email: string; name: string }, token: string) => Promise<void>;
}) {
  const { vault, state, urls, connect } = options;

  const { service } = flow;

  const callback = `${urls.api}/api/v1/${service}/callback`;

  const hasProject = async (orgId: string, projectId: string) =>
    (await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))).length > 0;

  const authorize = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    if (!(await flow.configured()) || !vault || !state) return sendError(res, 503, "not_configured", "Sign-in is not set up for this service on this server");
    res.json({ url: await flow.authorizeUrl(state.make({ userId: res.locals.user.id, orgId, projectId }), callback) });
  };

  const signInCallback = async (req: Request, res: Response) => {
    const back = (projectId: string | undefined, outcome: string) => res.redirect(`${urls.web}${projectId ? `/p/${projectId}/tools` : "/start"}?${service}=${outcome}`);
    const signed = state?.read(req.query.state);
    const { userId, orgId, projectId } = signed ?? {};
    if (!(await flow.configured()) || !vault || !orgId || !projectId || userId !== res.locals.user.id) return back(undefined, "invalid");
    // Roles can change between leaving and coming back.
    const [membership] = await withOrg(db, orgId, (tx) => findMemberRole(tx, orgId, userId!));
    if (!membership || !["admin", "owner"].includes(membership.role) || !(await hasProject(orgId, projectId))) return back(undefined, "invalid");
    if (req.query.error || typeof req.query.code !== "string") return back(projectId, "cancelled");
    const [org] = await withOrg(db, orgId, (tx) => findOrganizationStatus(tx, orgId));
    if (org?.status !== "active") return back(projectId, "invalid");
    try {
      await connect(orgId, projectId, res.locals.user, await flow.exchange(req.query.code, callback));
    } catch (error) {
      if (!(error instanceof ActionError)) throw error;
      return back(projectId, "error");
    }
    back(projectId, "connected");
  };

  return { authorize, signInCallback };
}
