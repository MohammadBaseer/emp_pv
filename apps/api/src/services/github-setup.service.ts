import { createGitHubApp, type GitHubApp, type GitHubAppConfig } from "../integrations/github-app.js";
import { type GitHub } from "../integrations/github.js";
import { type Vault } from "../utils/vault.js";
import { type Db } from "../utils/db.js";
import { findApp } from "../models/github-setup.model.js";

/** The GitHub App in use, or undefined when none is set up. */
export type AppProvider = () => Promise<GitHubApp | undefined>;

/** What a stored secret is bound to: one field cannot be used as another. */
export const sealedAs = (field: "client" | "key") => `github-app:${field}`;

export function appProvider(db: Db, vault: Vault | undefined, github: GitHub, fetcher?: typeof fetch, fixed?: GitHubAppConfig): AppProvider {
  const given = fixed && createGitHubApp(fixed, github, fetcher);
  return async () => {
    if (given) return given;
    if (!vault) return undefined;
    const [row] = await findApp(db);
    if (!row) return undefined;
    try {
      return createGitHubApp({
        appId: row.appId, slug: row.slug, clientId: row.clientId,
        clientSecret: vault.open(row.clientSecretEncrypted, sealedAs("client")),
        privateKey: vault.open(row.privateKeyEncrypted, sealedAs("key")),
      }, github, fetcher);
    } catch {
      // The server secret changed, so the app has to be set up again.
      console.warn("WARNING: the saved GitHub App can no longer be read; set up GitHub again");
      return undefined;
    }
  };
}
