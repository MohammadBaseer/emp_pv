// Outside Uswah: the code in the project's GitHub. With "code" access an employee reads files on the
// selected branch and may draft a pull request, which is opened only after an admin or owner approves.
import { randomBytes } from "node:crypto";
import { withOrg } from "@uswah/db";
import { z } from "zod";
import { employeeRepo } from "../models/github.model.js";
import { GitHubError, MAX_FILE_CHARS, readablePath, writablePath, type GitHub } from "../integrations/github.js";
import type { AppProvider } from "../services/github-setup.service.js";
import type { Db } from "../utils/db.js";
import { ActionError, type AgentTool, type Refusal, type Settings } from "./types.js";

const NAME = "propose_pull_request";
const LIST = "github_list_files";
const READ = "github_read_file";
const MAX_FILES = 10;
const MAX_LISTED = 500;

const title = z.string().trim().min(1).max(200);
const body = z.string().max(20_000);
const files = z.array(z.strictObject({ path: z.string().refine(writablePath), content: z.string().max(MAX_FILE_CHARS) }))
  .min(1).max(MAX_FILES).refine((list) => new Set(list.map((f) => f.path)).size === list.length);
const proposal = z.object({ title, body: body.default(""), files });
/** `before` is the file as the employee read it, or null for a new file. Never taken from the model. */
type Proposal = Omit<z.infer<typeof proposal>, "files"> & { files: { path: string; content: string; before?: string | null }[] };

const conflict = (message: string): Refusal => ({ status: 409, code: "conflict", message });

/** The file's text, or null when there is no such file. */
const current = (github: GitHub, token: string, repo: string, branch: string, path: string) =>
  github.fileText(token, repo, branch, path).catch((error: unknown) => {
    if (error instanceof GitHubError && error.status === 404) return null;
    throw error;
  });

export function githubCodeTool({ db, github, appProvider }: { db: Db; github: GitHub; appProvider: AppProvider }): AgentTool<Proposal> {
  /** Access is checked again each time, since it may have changed after the run was queued. */
  async function reader(settings: Settings, { orgId, employeeId }: { orgId: string; employeeId: string }) {
    const linked = await withOrg(db, orgId, (tx) => employeeRepo(tx, orgId, employeeId));
    const app = await appProvider();
    if (!app || linked?.level !== "code" || linked.repo !== settings.repo || linked.branch !== settings.branch) {
      throw new ActionError("This employee can no longer read the repository");
    }
    return app.installationToken(linked.installationId, linked.repositoryId, { contents: "read" });
  }

  return {
    definition: {
      name: NAME,
      description: "Draft one pull request for the project's GitHub repository. A person reviews it; it is opened only if they approve.",
      parameters: {
        type: "object",
        properties: {
          title: { type: "string" },
          body: { type: "string", description: "Markdown: what changes and why" },
          files: {
            type: "array",
            description: `Up to ${MAX_FILES} files to create or replace. Give the whole new content of each.`,
            items: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
          },
        },
        required: ["title", "files"],
      },
    },
    edit: { field: "pull", schema: z.strictObject({ title, body }) },
    approver: "admin",
    async offer(tx, { orgId, employeeId }) {
      const linked = await employeeRepo(tx, orgId, employeeId);
      if (linked?.level !== "code") return undefined;
      return {
        settings: { repo: linked.repo, branch: linked.branch },
        instruction: `You may read the code of the GitHub repository ${linked.repo} (branch ${linked.branch}) with ${LIST} and ${READ}, and draft a pull request with ${NAME}; a person decides whether it is opened. Read a file before you replace it, and keep everything you do not mean to change. You cannot run or test code.`,
      };
    },
    lookups: {
      definitions: [
        { name: LIST, description: "List the files in the repository.", parameters: { type: "object", properties: { folder: { type: "string", description: "Only files under this folder" } } } },
        { name: READ, description: "Read one text file.", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
      ],
      async run(call, settings, who, seen) {
        try {
          if (call.name === LIST) {
            const folder = typeof call.args.folder === "string" ? call.args.folder.replace(/^\/+|\/+$/g, "") : "";
            const { paths, truncated } = await github.files(await reader(settings, who), settings.repo, settings.branch);
            const found = folder ? paths.filter((p) => p.startsWith(`${folder}/`)) : paths;
            const more = truncated || found.length > MAX_LISTED ? "\n(The list is not complete. Ask for one folder.)" : "";
            return `${found.slice(0, MAX_LISTED).join("\n") || "No files"}${more}`;
          }
          const path = typeof call.args.path === "string" ? call.args.path : "";
          if (!readablePath(path)) return "That path cannot be read.";
          const text = await github.fileText(await reader(settings, who), settings.repo, settings.branch, path);
          seen.set(path, text);
          return text || "(The file is empty.)";
        } catch (error) {
          if (!(error instanceof ActionError)) throw error;
          return error.message;
        }
      },
    },
    // An existing file may be replaced only by someone who has read it.
    async prepare(pull, settings, who, seen) {
      try {
        const files: Proposal["files"] = [];
        let token: string | undefined;
        for (const { path, content } of pull.files) {
          let before: string | null | undefined = seen.get(path);
          if (before === undefined) {
            token ??= await reader(settings, who);
            before = await current(github, token, settings.repo, settings.branch, path);
            if (before !== null) return { problem: `${path} already exists. Read it with ${READ} before replacing it, then draft the pull request again.` };
          }
          files.push({ path, content, before });
        }
        return { value: { ...pull, files } };
      } catch (error) {
        if (!(error instanceof ActionError)) throw error;
        return { problem: `The pull request could not be checked: ${error.message}` };
      }
    },
    // A proposal with any file that is not allowed is dropped whole, never partly.
    read(calls) {
      const args = calls.find((call) => call.name === NAME)?.args;
      const found = proposal.safeParse(args);
      return found.success ? found.data : undefined;
    },
    request: (pull, { repo, branch }) => ({ summary: `Open a pull request in ${repo}`, payload: { pull: { repo, base: branch, ...pull } } }),
    // Only the title and description can be edited; the files stay as drafted.
    edited: (payload, edit) => ({ pull: { ...payload.pull!, ...(edit as { title: string; body: string }) } }),
    async approve(tx, { approval, payload }) {
      const pull = payload.pull!;
      const linked = await employeeRepo(tx, approval.organizationId, approval.employeeId);
      if (linked?.repo !== pull.repo || linked.level !== "code") return conflict(`This employee can no longer change code in ${pull.repo}. Allow it again, or reject this request`);
      const { installationId, repositoryId } = linked;
      return {
        service: "github",
        unsureHint: `Check ${pull.repo} before asking again: the pull request may have been opened.`,
        async run() {
          const app = await appProvider();
          if (!app) throw new ActionError("GitHub is not set up on this server");
          const token = await app.installationToken(installationId, repositoryId, { contents: "write", pull_requests: "write" }).catch((error: Error) => {
            throw error instanceof ActionError
              ? new ActionError(`${error.message.replace(/\.$/, "")}. The GitHub App needs write access to Contents and Pull requests`)
              : error;
          });
          // What the person compared against must still be what is there; nothing has been sent yet.
          for (const { path, before } of pull.files) {
            if (before === undefined) continue;
            const now = await current(github, token, pull.repo, pull.base, path).catch((error: Error) => {
              throw error instanceof ActionError ? new ActionError(error.message) : error;
            });
            if (now !== before) throw new ActionError(`${path} changed on ${pull.base} after this draft. Reject it and run the task again`);
          }
          // A new name each time, so that trying again does not collide with a half-finished attempt.
          return github.openPullRequest(token, pull.repo, { ...pull, head: `uswah/${approval.id.slice(0, 8)}-${randomBytes(3).toString("hex")}` });
        },
      };
    },
  };
}
