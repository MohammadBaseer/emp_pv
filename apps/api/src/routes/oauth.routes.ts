// Oauth: addresses and who may call them.
import { Router } from "express";
import { type Vault } from "../utils/vault.js";
import { type createState } from "../utils/state.js";
import { requireRole } from "../middleware/require-role.js";
import { type Db } from "../utils/db.js";
import { oauthController } from "../controllers/oauth.controller.js";
import { OAuthFlow } from "../config/oauth.js";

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
  const { service } = flow;
  const controller = oauthController(db, flow, options);

  router.post(`/orgs/:orgId/projects/:projectId/${service}/authorize`, requireRole(db, "admin"), controller.authorize);
  // The service sends the browser back here after the sign-in.
  router.get(`/${service}/callback`, controller.signInCallback);
}
