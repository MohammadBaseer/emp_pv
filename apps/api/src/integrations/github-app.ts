// The GitHub App client: signs in as the app and lists what a person can reach. Nothing long-lived is stored.
import { createSign } from "node:crypto";
import { GitHubError, type GitHub } from "../integrations/github.js";
import { type GitHubAccount as Account } from "../models/github.model.js";

export interface GitHubAppConfig {
  appId: string;
  /** The app's name in its GitHub URL. */
  slug: string;
  clientId: string;
  clientSecret: string;
  /** PEM text. */
  privateKey: string;
}

export interface Repo {
  id: number; full_name: string; name: string; owner: { login: string }; private: boolean; description: string | null;
  default_branch: string; html_url: string; has_issues: boolean;
}

export interface Installation { id: number; account: { login: string; avatar_url: string } }

export const PAGES = 10; // Up to 1,000 entries per list.

export function createGitHubApp(config: GitHubAppConfig, github: GitHub, fetcher: typeof fetch = fetch) {
  const appJwt = () => {
    const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const body = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iat: now - 60, exp: now + 540, iss: config.appId })}`;
    return `${body}.${createSign("RSA-SHA256").update(body).sign(config.privateKey, "base64url")}`;
  };

  /** A token for one installation, valid for about an hour. Never stored or sent to the browser. */
  async function installationToken(installationId: number, repositoryId?: number, permissions: Record<string, "read" | "write"> = { issues: "write" }) {
    const made = await github.request<{ token: string }>(appJwt(), `/app/installations/${installationId}/access_tokens`,
      repositoryId ? { repository_ids: [repositoryId], permissions: { ...permissions, metadata: "read" } } : {});
    return made.token;
  }

  async function pages<T>(token: string, path: string, pick: (data: unknown) => T[]) {
    const all: T[] = [];
    for (let page = 1; page <= PAGES; page++) {
      const found = pick(await github.request(token, `${path}?per_page=100&page=${page}`));
      all.push(...found);
      if (found.length < 100) break;
    }
    return all;
  }
  const repoList = (data: unknown) => (data as { repositories: Repo[] }).repositories;

  return {
    installationToken,
    authorizeUrl: (state: string, redirectUri: string) =>
      `https://github.com/login/oauth/authorize?${new URLSearchParams({ client_id: config.clientId, redirect_uri: redirectUri, state })}`,
    installUrl: (state: string) => `https://github.com/apps/${encodeURIComponent(config.slug)}/installations/new?${new URLSearchParams({ state })}`,

    /**
     * What the person who signed in can actually reach. An installation id in a callback URL proves nothing,
     * so only this list is ever trusted. The user's token is used here and then discarded.
     */
    async accountsFor(code: string): Promise<Account[]> {
      const res = await fetcher("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { accept: "application/json", "content-type": "application/json", "user-agent": "uswah-app" },
        body: JSON.stringify({ client_id: config.clientId, client_secret: config.clientSecret, code }),
        signal: AbortSignal.timeout(20_000),
        redirect: "error",
      }).catch(() => {
        throw new GitHubError("GitHub could not be reached or took too long", true);
      });
      const { access_token: token } = (await res.json().catch(() => ({}))) as { access_token?: string };
      if (!token) throw new GitHubError("GitHub did not accept the sign-in. Please try again.");
      const installed = await pages<Installation>(token, "/user/installations", (d) => (d as { installations: Installation[] }).installations);
      return Promise.all(installed.map(async (i) => ({
        installationId: i.id, login: i.account.login, avatarUrl: i.account.avatar_url,
        repositoryIds: (await pages<Repo>(token, `/user/installations/${i.id}/repositories`, repoList)).map((r) => r.id),
      })));
    },

    /** Repositories that are both granted to the app and reachable by the person who connected. */
    async repositories(accounts: Account[]) {
      const lists = await Promise.all(accounts.map(async (account) => {
        const allowed = new Set(account.repositoryIds);
        const found = await pages<Repo>(await installationToken(account.installationId), "/installation/repositories", repoList);
        return found.filter((r) => allowed.has(r.id)).map((r) => ({
          id: r.id, installationId: account.installationId, fullName: r.full_name, name: r.name, owner: r.owner.login,
          private: r.private, description: r.description, defaultBranch: r.default_branch, url: r.html_url, hasIssues: r.has_issues,
        }));
      }));
      return lists.flat();
    },

    async branches(installationId: number, fullName: string) {
      const token = await installationToken(installationId);
      return (await pages<{ name: string }>(token, `/repos/${fullName}/branches`, (d) => d as { name: string }[])).map((b) => b.name);
    },
    async hasBranch(installationId: number, fullName: string, branch: string) {
      try {
        await github.request(await installationToken(installationId), `/repos/${fullName}/branches/${encodeURIComponent(branch)}`);
        return true;
      } catch (error) {
        if (error instanceof GitHubError && error.status === 404) return false;
        throw error;
      }
    },
  };
}

export type GitHubApp = ReturnType<typeof createGitHubApp>;
