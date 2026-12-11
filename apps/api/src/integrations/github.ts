// The GitHub client: calls GitHub's API with a short-lived token, and says which paths may be read or written.
import { ActionError } from "../tools/types.js";

/** Files that usually hold secrets are never read or written. */
export const SECRET_FILE = /(^|\/)(\.env(?!\.(example|sample)$)[^/]*|[^/]*\.(pem|key|p12|pfx)|id_rsa|id_ed25519|\.npmrc)$/i;

/** A plain path inside the repository that an employee may read. */
export const readablePath = (path: string) =>
  path.length > 0 && path.length <= 300 && !path.includes("\\") && !SECRET_FILE.test(path) &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");

/** `.github` holds automation that runs with the repository's secrets, so it is never written. */
export const writablePath = (path: string) => readablePath(path) && path.split("/")[0].toLowerCase() !== ".github";

/** Longer files are refused, not cut: a cut copy could later replace the whole file. */
export const MAX_FILE_CHARS = 60_000;

export const encoded = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** `unsure`: the request may or may not have reached GitHub, so it must not be repeated blindly. */
export class GitHubError extends ActionError {
  constructor(message: string, readonly unsure = false, readonly status?: number) {
    super(message);
  }
}

export function createGitHub(fetcher: typeof fetch = fetch) {
  /** `path` starts with "/" and is appended to GitHub's API address; a body makes it a POST. */
  async function request<T>(token: string, path: string, body?: unknown): Promise<T> {
    const res = await fetcher(`https://api.github.com${path}`, {
      method: body ? "POST" : "GET",
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "uswah-app", "x-github-api-version": "2022-11-28" },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000),
      redirect: "error",
    }).catch(() => {
      throw new GitHubError("GitHub could not be reached or took too long", true);
    });
    const data = (await res.json().catch(() => ({}))) as { message?: string };
    if (!res.ok) throw new GitHubError(`GitHub refused the request (${res.status}): ${data.message ?? "no details"}`.slice(0, 300), res.status >= 500, res.status);
    return data as T;
  }
  return {
    request,
    /** Paths of the files on a branch. `truncated` when GitHub did not send them all. */
    async files(token: string, repo: string, branch: string) {
      const found = await request<{ tree: { path: string; type: string }[]; truncated?: boolean }>(token, `/repos/${repo}/git/trees/${encoded(branch)}?recursive=1`);
      return { paths: found.tree.filter((e) => e.type === "blob" && readablePath(e.path)).map((e) => e.path), truncated: !!found.truncated };
    },
    async fileText(token: string, repo: string, branch: string, path: string) {
      const found = await request<{ type?: string; content?: string; encoding?: string }>(token, `/repos/${repo}/contents/${encoded(path)}?ref=${encodeURIComponent(branch)}`);
      if (found.type !== "file" || found.encoding !== "base64") throw new GitHubError("That is not a file that can be read");
      const text = Buffer.from(found.content ?? "", "base64").toString("utf8");
      if (text.includes("\0")) throw new GitHubError("That file is not text");
      if (text.length > MAX_FILE_CHARS) throw new GitHubError("That file is too large to read");
      return text;
    },
    /**
     * One commit on a new branch, then a pull request into `base`. The base branch is never changed.
     * Only the last step can be unsure: before it, at worst an unused branch is left behind.
     */
    async openPullRequest(token: string, repo: string, pull: { base: string; head: string; title: string; body: string; files: { path: string; content: string }[] }) {
      const safely = <T>(work: Promise<T>) => work.catch((error: Error) => {
        throw error instanceof GitHubError ? new GitHubError(error.message, false, error.status) : error;
      });
      const git = `/repos/${repo}/git`;
      const ref = await safely(request<{ object: { sha: string } }>(token, `${git}/ref/heads/${encoded(pull.base)}`));
      const parent = ref.object.sha;
      const commit = await safely(request<{ tree: { sha: string } }>(token, `${git}/commits/${parent}`));
      const tree = await safely(request<{ sha: string }>(token, `${git}/trees`, {
        base_tree: commit.tree.sha, tree: pull.files.map((f) => ({ path: f.path, mode: "100644", type: "blob", content: f.content })),
      }));
      const made = await safely(request<{ sha: string }>(token, `${git}/commits`, { message: pull.title, tree: tree.sha, parents: [parent] }));
      await safely(request(token, `${git}/refs`, { ref: `refs/heads/${pull.head}`, sha: made.sha }));
      const opened = await request<{ html_url?: string }>(token, `/repos/${repo}/pulls`, { title: pull.title, body: pull.body, head: pull.head, base: pull.base });
      return opened.html_url ?? "";
    },
    /** Titles of open issues; GitHub lists pull requests here too, so those are left out. */
    openIssues: async (token: string, repo: string) =>
      (await request<{ number: number; title: string; pull_request?: unknown }[]>(token, `/repos/${repo}/issues?state=open&per_page=30`))
        .filter((issue) => !issue.pull_request),
    createIssue: async (token: string, repo: string, issue: { title: string; body: string }) =>
      (await request<{ html_url?: string }>(token, `/repos/${repo}/issues`, issue)).html_url ?? "",
  };
}

export type GitHub = ReturnType<typeof createGitHub>;
