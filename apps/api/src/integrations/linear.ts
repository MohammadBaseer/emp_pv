// The Linear client: calls Linear with a project's key. It stores nothing.
import { postForm, type OAuthApp } from "../config/oauth.js";
import { ActionError } from "../tools/types.js";

/** `unsure`: the request may or may not have reached Linear, so it must not be repeated blindly. */
export class LinearError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface LinearTeam {
  id: string;
  key: string;
  name: string;
}

export interface LinearIssue {
  identifier: string;
  title: string;
  state: string;
  assignee: string | null;
}

export const REFUSED = "Linear no longer accepts the key. Connect Linear again";

export function createLinear(fetcher: typeof fetch = fetch, getApp?: () => Promise<OAuthApp | undefined>) {
  async function call<T>(key: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
    const res = await fetcher("https://api.linear.app/graphql", {
      method: "POST",
      // A personal key goes as it is; a token from the sign-in goes as a bearer token.
      headers: { authorization: key.startsWith("lin_api_") ? key : `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new LinearError("Linear could not be reached or took too long", true);
    });
    if (res.status === 401 || res.status === 403) throw new LinearError(REFUSED, false, "invalid_auth");
    if (res.status === 429) throw new LinearError("Linear asked us to slow down. Try again in a minute", false, "ratelimited");
    if (res.status >= 500) throw new LinearError(`Linear had a problem (${res.status})`, true);
    const data = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message?: string; extensions?: { type?: string } }[] };
    if (data.errors?.length) {
      const first = data.errors[0];
      if (/auth/i.test(first.extensions?.type ?? "")) throw new LinearError(REFUSED, false, "invalid_auth");
      throw new LinearError(`Linear refused the request: ${(first.message ?? "unknown error").slice(0, 200)}`);
    }
    if (!data.data) throw new LinearError(`Linear gave no answer (${res.status})`, res.ok);
    return data.data;
  }
  return {
    /** Whether the server has an app of its own, so that admins can sign in instead of pasting a key. */
    oauth: {
      service: "linear" as const,
      configured: async () => !!(await getApp?.()),
      authorizeUrl: async (state: string, redirectUri: string) => {
        const app = (await getApp?.())!;
        return `https://linear.app/oauth/authorize?${new URLSearchParams({ client_id: app!.clientId, redirect_uri: redirectUri, response_type: "code", scope: "read,issues:create", state })}`;
      },
      /** Trades the code for an access token. */
      async exchange(code: string, redirectUri: string) {
        const app = (await getApp?.())!;
        const { data } = await postForm(fetcher, "https://api.linear.app/oauth/token", { code, client_id: app!.clientId, client_secret: app!.clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code" })
          .catch(() => { throw new LinearError("Linear could not be reached or took too long", true); });
        if (typeof data.access_token !== "string") throw new LinearError(`Linear did not complete the sign-in (${String(data.error ?? "unknown")})`);
        return data.access_token;
      },
    },
    /** Which workspace and person a key belongs to. */
    async identify(key: string) {
      const found = await call<{ viewer: { name: string }; organization: { id: string; name: string; urlKey: string } }>(
        key, "query { viewer { name } organization { id name urlKey } }");
      return { workspaceId: found.organization.id, workspaceName: found.organization.name, urlKey: found.organization.urlKey, userName: found.viewer.name };
    },
    /** The teams the key can see, at most 100. */
    async teams(key: string): Promise<LinearTeam[]> {
      const found = await call<{ teams: { nodes: LinearTeam[] } }>(key, "query { teams(first: 100) { nodes { id key name } } }");
      return found.teams.nodes.map((t) => ({ id: t.id, key: t.key, name: t.name }));
    },
    /** The most recently changed issues that are not finished, newest first. */
    async openIssues(key: string, teamId: string, limit: number): Promise<LinearIssue[]> {
      const found = await call<{ team: { issues: { nodes: { identifier: string; title: string; state: { name: string }; assignee: { name: string } | null }[] } } }>(
        key,
        `query($id: String!, $n: Int!) { team(id: $id) { issues(first: $n, orderBy: updatedAt, filter: { state: { type: { nin: ["completed", "canceled"] } } }) { nodes { identifier title state { name } assignee { name } } } } }`,
        { id: teamId, n: limit });
      return found.team.issues.nodes.map((i) => ({ identifier: i.identifier, title: i.title, state: i.state.name, assignee: i.assignee?.name ?? null }));
    },
    /** Creates an issue and returns a link to it. */
    async createIssue(key: string, teamId: string, title: string, description: string) {
      const made = await call<{ issueCreate: { success: boolean; issue?: { url: string } } }>(
        key,
        "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }",
        { input: { teamId, title, description } });
      if (!made.issueCreate.success || !made.issueCreate.issue) throw new LinearError("Linear did not create the issue");
      return made.issueCreate.issue.url;
    },
  };
}

export type Linear = ReturnType<typeof createLinear>;
