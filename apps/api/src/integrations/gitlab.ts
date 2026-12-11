// The GitLab client: calls gitlab.com with a project's token. It stores nothing.
import { cappedText } from "../utils/capped-text.js";
import { ActionError } from "../tools/types.js";

/** `unsure`: the request may or may not have reached GitLab, so it must not be repeated blindly. */
export class GitLabError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly code?: string) {
    super(message);
  }
}

export interface GitLabProject {
  /** GitLab's number, as text. */
  id: string;
  /** Like "group/name". */
  path: string;
}

/** Only gitlab.com: an address typed by a user could point the server at its own network. */
export const API = "https://gitlab.com/api/v4";

export function createGitLab(fetcher: typeof fetch = fetch) {
  async function send(token: string, path: string, body?: object): Promise<Response> {
    const res = await fetcher(`${API}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "private-token": token, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new GitLabError("GitLab could not be reached or took too long", true);
    });
    if (res.status === 401) throw new GitLabError("GitLab no longer accepts the token. Connect GitLab again", false, "invalid_auth");
    if (res.status === 403) throw new GitLabError("GitLab says the token is not allowed to do this. Creating issues needs a token with the api scope", false, "forbidden");
    if (res.status === 404) throw new GitLabError("GitLab did not find it", false, "not_found");
    if (res.status === 429) throw new GitLabError("GitLab asked us to slow down. Try again in a minute", false, "ratelimited");
    if (res.status >= 500) throw new GitLabError(`GitLab had a problem (${res.status})`, true);
    if (!res.ok) throw new GitLabError(`GitLab refused the request (${res.status})`);
    return res;
  }
  async function json<T>(token: string, path: string, body?: object): Promise<T> {
    const res = await send(token, path, body);
    return (await res.json().catch(() => {
      throw new GitLabError("GitLab gave an answer that could not be read", true);
    })) as T;
  }
  const of = (projectId: string) => `/projects/${encodeURIComponent(projectId)}`;
  return {
    /** Who the token belongs to. */
    async identify(token: string) {
      const me = await json<{ username: string; name: string }>(token, "/user");
      return { username: me.username, name: me.name };
    },
    /** The projects the token's account is a member of, most recently used first, at most 100. */
    async projects(token: string): Promise<GitLabProject[]> {
      const found = await json<{ id: number; path_with_namespace: string }[]>(token, "/projects?membership=true&simple=true&archived=false&order_by=last_activity_at&per_page=100");
      return found.map((p) => ({ id: String(p.id), path: p.path_with_namespace }));
    },
    async openIssues(token: string, projectId: string, limit: number) {
      const found = await json<{ iid: number; title: string; assignee: { name: string } | null }[]>(token, `${of(projectId)}/issues?state=opened&order_by=updated_at&per_page=${limit}`);
      return found.map((i) => ({ number: i.iid, title: i.title, assignee: i.assignee?.name ?? null }));
    },
    async openMergeRequests(token: string, projectId: string, limit: number) {
      const found = await json<{ iid: number; title: string; source_branch: string; target_branch: string }[]>(token, `${of(projectId)}/merge_requests?state=opened&order_by=updated_at&per_page=${limit}`);
      return found.map((m) => ({ number: m.iid, title: m.title, from: m.source_branch, to: m.target_branch }));
    },
    /** File paths on the default branch, at most 100. An empty repository has none. */
    async files(token: string, projectId: string) {
      try {
        const found = await json<{ path: string; type: string }[]>(token, `${of(projectId)}/repository/tree?recursive=true&per_page=100`);
        return found.filter((f) => f.type === "blob").map((f) => f.path);
      } catch (error) {
        if (error instanceof GitLabError && error.code === "not_found") return [];
        throw error;
      }
    },
    /** The start of one file from the default branch, as text: at most `limit` characters. */
    async file(token: string, projectId: string, path: string, limit: number) {
      return cappedText(await send(token, `${of(projectId)}/repository/files/${encodeURIComponent(path)}/raw?ref=HEAD`), limit);
    },
    /** Creates an issue and returns a link to it. */
    async createIssue(token: string, projectId: string, title: string, description: string) {
      // A line starting with "/" is a command to GitLab ("/close", "/assign"); the backslash keeps it plain text.
      const plain = description.replace(/^([ \t]*)\//gm, "$1\\/");
      const made = await json<{ web_url?: string }>(token, `${of(projectId)}/issues`, { title, description: plain });
      if (!made.web_url) throw new GitLabError("GitLab did not say that the issue was created", true);
      return made.web_url;
    },
  };
}

export type GitLab = ReturnType<typeof createGitLab>;
