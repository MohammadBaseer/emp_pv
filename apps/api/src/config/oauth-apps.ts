// The server's apps with Google, Slack, Linear and Notion, as the rest of the server reads them.
import { type Vault } from "../utils/vault.js";
import { type OAuthApp } from "../config/oauth.js";
import { type Db } from "../utils/db.js";
import { findApp } from "../models/oauth-apps.model.js";

export const OAUTH_SERVICES = ["google", "slack", "linear", "notion"] as const;

export type OAuthService = (typeof OAUTH_SERVICES)[number];

export type AppLookup = () => Promise<OAuthApp | undefined>;

/** What a stored secret is bound to: one service's secret cannot be used as another's. */
export const sealedFor = (service: OAuthService) => `oauth-app:${service}`;

/** `fixed` is for tests: it is used instead of the database. */
export function createOAuthApps(db: Db, vault: Vault | undefined, fixed: Partial<Record<OAuthService, OAuthApp>> = {}) {
  const get = async (service: OAuthService): Promise<OAuthApp | undefined> => {
    if (fixed[service]) return fixed[service];
    if (!vault) return undefined;
    const [row] = await findApp(db, service);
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
