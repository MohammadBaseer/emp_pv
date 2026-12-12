// Throwaway API for the web end-to-end tests: in-memory database, one seeded user.
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import { createAuthHolder } from "../src/config/auth-holder.js";
import { createVault } from "../src/utils/vault.js";
import { GOOGLE_SCOPES } from "../src/models/google-connections.model.js";
import { createOAuthApps } from "../src/config/oauth-apps.js";
import { seedUser } from "../src/config/seed.js";
import { PageError } from "../src/integrations/web-page.js";

const port = Number(process.env.PORT ?? 4100);
const db = drizzle(new PGlite({ extensions: { citext } }));
await migrate(db, { migrationsFolder: fileURLToPath(new URL("../../../packages/db/migrations", import.meta.url)) });
// Account emails are kept here, so that the browser test can follow their links.
const sent: { to: string; subject: string; text: string }[] = [];
const appSecret = randomBytes(32).toString("hex");
const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const googleApp = createOAuthApps(db, createVault(appSecret));
// Like the real server: the sign-in is rebuilt when the Google app is entered or removed.
const holder = createAuthHolder(
  (google) => createAuth({
    email: { send: async (message) => void sent.push(message), webOrigin },
    db,
    secret: appSecret,
    baseUrl: `http://localhost:${port}`,
    trustedOrigins: [webOrigin],
    google: google && { ...google, redirectURI: `${webOrigin}/api/auth/callback/google` },
  }),
  () => googleApp.get("google"),
);
await holder.refresh();
const auth = holder.auth;
await seedUser(auth);
// Its own account, because a reset signs the account out everywhere.
await seedUser(auth, { SEED_USER_NAME: "Rita", SEED_USER_EMAIL: "reset@example.test", SEED_USER_PASSWORD: randomBytes(12).toString("hex") });
// Its own account for the two-factor test, which signs in and out. A made-up password for a throwaway test database.
await seedUser(auth, { SEED_USER_NAME: "Tess", SEED_USER_EMAIL: "twofactor@example.test", SEED_USER_PASSWORD: "tess-test-password-1" });
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs8", format: "pem" } });
const repo = (id: number, name: string, isPrivate: boolean) => ({
  id, name, full_name: `acme/${name}`, owner: { login: "acme" }, private: isPrivate, description: `The ${name} code`, default_branch: "main", has_issues: true,
});
const repos = { repositories: [repo(1, "web", true), repo(2, "docs", false)] };
let pullAttempts = 0;
function pretendGitHub(url: string, method?: string): unknown {
  const at = url.replace(/\?.*$/, "");
  if (at.endsWith("/contents/README.md")) return { type: "file", encoding: "base64", content: Buffer.from("# Old title\nKeep this line\n").toString("base64") };
  if (at.includes("/git/ref/")) return { object: { sha: "base" } };
  if (at.includes("/git/commits")) return { sha: "commit", tree: { sha: "tree" } };
  if (at.endsWith("/git/trees") || at.endsWith("/git/refs")) return { sha: "made" };
  // Refused once, so that the browser test sees how a refusal is shown.
  if (at.endsWith("/pulls")) {
    return pullAttempts++ ? { html_url: "https://github.com/acme/web/pull/2" } : new Response(JSON.stringify({ message: "Not allowed yet." }), { status: 422 });
  }
  if (at.endsWith("/conversions")) {
    return { id: 1, slug: "uswah-test", client_id: "test-client", client_secret: "not-a-secret", pem: privateKey };
  }
  if (at.endsWith("/login/oauth/access_token")) return { access_token: "pretend" };
  if (at.endsWith("/user/installations")) return { installations: [{ id: 7, account: { login: "acme", avatar_url: "data:image/gif;base64,R0lGODlhAQABAAAAACw=" } }] };
  if (at.endsWith("/repositories")) return repos;
  if (at.endsWith("/access_tokens")) return { token: "pretend" };
  if (at.endsWith("/branches")) return [{ name: "main" }, { name: "develop" }];
  if (at.endsWith("/issues")) return method === "POST" ? { html_url: "https://github.com/acme/web/issues/1" } : [];
  return {};
}
const app = createApp({
  auth,
  db,
  // Pretend results: the real evals have their own test.
  evalRunner: async (_model, chosen, options) => {
    const results = chosen.map((c, i) => ({ name: c.name, expects: c.expects, problem: i === 0 ? undefined : i === 1 ? "the run did not succeed (failed): quota used up" : "the fact is missing", answer: "A pretend answer.", seconds: 1, tokens: 2 }));
    for (const result of results) options?.onResult?.(result);
    return results;
  },
  secret: appSecret,
  onGoogleAppChanged: holder.refresh,
  // A pretend web: no request leaves the machine.
  pageFetcher: async (url) => {
    if (url.includes("missing")) throw new PageError("The page answered with status 404.");
    return { title: "Company handbook", content: "Refunds take 5 days." };
  },
  // A pretend GitHub: no request leaves the machine. The browser test sets up the app itself.
  githubFetch: async (url, init) => {
    const answer = pretendGitHub(String(url), init?.method);
    return answer instanceof Response ? answer : new Response(JSON.stringify(answer));
  },
  // A pretend Slack workspace (Acme) with two channels: no request leaves the machine.
  slackFetch: async (input) => {
    const method = new URL(String(input)).pathname.split("/").pop();
    const answer = (data: object) => new Response(JSON.stringify({ ok: true, ...data }));
    if (method === "oauth.v2.access") return answer({ access_token: "xoxb-1111-2222-e2e" });
    if (method === "auth.test") return answer({ team: "Acme", team_id: "T1", user_id: "UBOT" });
    if (method === "conversations.list") return answer({ channels: [{ id: "C0000001", name: "general" }, { id: "G0000003", name: "leads", is_private: true }] });
    if (method === "conversations.history") return answer({ messages: [{ ts: "1700000000.000", user: "U1", text: "Release is on Friday" }] });
    if (method === "chat.postMessage") return answer({ ts: "1700000300.000", channel: "C0000001" });
    return answer({ permalink: "https://acme.slack.com/archives/C0000001/p1700000300000" });
  },
  // A pretend Linear workspace (Acme) with two teams: no request leaves the machine.
  linearFetch: async (input, init) => {
    if (String(input).endsWith("/oauth/token")) return new Response(JSON.stringify({ access_token: "lin_oauth_e2e" }));
    const { query } = JSON.parse(String(init?.body)) as { query: string };
    const answer = (data: object) => new Response(JSON.stringify({ data }));
    if (query.includes("viewer")) return answer({ viewer: { name: "Dana Reyes" }, organization: { id: "org-1", name: "Acme", urlKey: "acme" } });
    if (query.includes("teams(first")) return answer({ teams: { nodes: [{ id: "team-eng-0001", key: "ENG", name: "Engineering" }, { id: "team-ops-0002", key: "OPS", name: "Operations" }] } });
    if (query.includes("issueCreate")) return answer({ issueCreate: { success: true, issue: { url: "https://linear.app/acme/issue/ENG-7/plan-the-sprint" } } });
    return answer({ team: { issues: { nodes: [{ identifier: "ENG-1", title: "Fix login", state: { name: "Todo" }, assignee: null }] } } });
  },
  // A pretend GitLab with one project: no request leaves the machine.
  gitlabFetch: async (input, init) => {
    const path = new URL(String(input)).pathname.replace("/api/v4", "");
    const answer = (data: object) => new Response(JSON.stringify(data));
    if (path === "/user") return answer({ username: "dana", name: "Dana Reyes" });
    if (path === "/projects") return answer([{ id: 11, path_with_namespace: "acme/web" }]);
    if (path.endsWith("/issues") && init?.method === "POST") return answer({ web_url: "https://gitlab.com/acme/web/-/issues/7" });
    return answer([]);
  },
  // A pretend Facebook Page with a linked Instagram account: no request leaves the machine.
  metaFetch: async (input, init) => {
    const url = new URL(String(input));
    const answer = (data: object) => new Response(JSON.stringify(data));
    if (url.pathname === "/me") {
      return answer((url.searchParams.get("fields") ?? "").startsWith("instagram") ? { instagram_business_account: { id: "900", username: "acme.shop" } } : { id: "100", name: "Acme Shop", category: "Store" });
    }
    if (url.pathname === "/100/feed") return answer({ id: "100_555" });
    if (url.pathname === "/900/media" && init?.method === "POST") return answer({ id: "777" });
    if (url.pathname === "/900/media_publish") return answer({ id: "888" });
    if (url.pathname === "/888") return answer({ permalink: "https://www.instagram.com/p/abc/" });
    return answer({ data: [] });
  },
  // A pretend Notion workspace (Acme) with a page and a database: no request leaves the machine.
  notionFetch: async (input) => {
    const path = new URL(String(input)).pathname.replace(/^\/v1\//, "");
    const answer = (data: object) => new Response(JSON.stringify(data));
    if (path === "oauth/token") return answer({ access_token: "ntn_" + "e".repeat(30) });
    if (path === "users/me") return answer({ name: "Uswah", bot: { workspace_name: "Acme" } });
    if (path === "search") {
      return answer({ results: [
        { object: "page", id: "11111111-1111-4111-8111-111111111111", properties: { Name: { type: "title", title: [{ plain_text: "Company handbook" }] } } },
        { object: "database", id: "22222222-2222-4222-8222-222222222222", title: [{ plain_text: "Projects" }] },
      ] });
    }
    if (path === "pages") return answer({ url: "https://www.notion.so/Onboarding-guide-abc123" });
    if (path.startsWith("blocks/")) return answer({ results: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: "Refunds take 5 days." }] } }] });
    return answer({ results: [] });
  },
  // The apps with Google, Slack, Linear and Notion are entered by the browser test on the admin page; the pretend services answer.
  googleFetch: async (input, init) => {
    const url = new URL(String(input));
    const answer = (data: object) => new Response(JSON.stringify(data));
    const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64url");
    // Gmail, Calendar, Drive and Sheets each sign in on their own; the pretend Google allows whatever is asked.
    if (url.pathname === "/token") {
      const form = new URLSearchParams(String(init?.body ?? ""));
      if (form.get("grant_type") === "authorization_code") return answer({ refresh_token: "1//e2e-refresh", access_token: "ya29.e2e", scope: `openid email ${Object.values(GOOGLE_SCOPES).flat().join(" ")}` });
      return answer({ access_token: "ya29.e2e" });
    }
    if (url.pathname === "/revoke") return answer({});
    if (url.host === "openidconnect.googleapis.com") return answer({ email: "ops@acme.test" });
    if (url.pathname.startsWith("/calendar/v3/calendars/primary/events/") && init?.method === "PATCH") return answer({ id: url.pathname.split("/").pop() });
    if (url.pathname === "/calendar/v3/calendars/primary/events") {
      if (init?.method === "POST") return answer({ id: "e1", htmlLink: "https://www.google.com/calendar/event?eid=e2e" });
      // An all-day event today, so that the team calendar page has something from Google to show.
      const today = new Date();
      const plain = (offset: number) => new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
      return answer({ timeZone: "Europe/Berlin", items: [{ id: "g-e2e-1", summary: "Planning day", start: { date: plain(0) }, end: { date: plain(1) } }, { summary: "Team sync", start: { dateTime: "2026-12-08T10:00:00+01:00" }, end: { dateTime: "2026-12-08T11:00:00+01:00" } }] });
    }
    if (url.pathname === "/drive/v3/files/FOLDER1AAAAAAAA") return answer({ id: "FOLDER1AAAAAAAA", name: "Shared folder", mimeType: "application/vnd.google-apps.folder" });
    if (url.pathname === "/drive/v3/files") return answer({ files: (url.searchParams.get("q") ?? "").includes("FOLDER1AAAAAAAA") ? [{ id: "FILEDOC1AAAAAAA", name: "Refund policy", mimeType: "application/vnd.google-apps.document", modifiedTime: "2026-12-01T10:00:00Z" }] : [] });
    if (url.pathname === "/drive/v3/files/FILEDOC1AAAAAAA/export") return new Response("Refunds take 5 days.");
    if (url.host === "sheets.googleapis.com") {
      if (url.pathname === "/v4/spreadsheets/SHEET1AAAAAAAAAAAA") return answer({ properties: { title: "Stock list" }, sheets: [{ properties: { title: "Items" } }] });
      return init?.method ? answer({}) : answer({ values: [["Item", "Count"], ["Pens", "4"]] });
    }
    if (url.pathname.endsWith("/profile")) return answer({ emailAddress: "ops@acme.test" });
    if (url.pathname.endsWith("/messages/send")) return answer({ id: "m9", threadId: "t9" });
    if (url.pathname.endsWith("/messages")) return answer({ messages: [{ id: "m1" }] });
    return answer({ internalDate: "1700000000000", payload: { headers: [{ name: "From", value: "Sam <sam@client.test>" }, { name: "Subject", value: "Refund question" }], parts: [{ mimeType: "text/plain", body: { data: b64("When will my refund arrive?") } }] } });
  },
  llm: { model: "fake",
    // Chat answers arrive in two pieces, a moment apart, so the browser test can see the answer being written.
    stream: async (input, onText) => {
      // A message asking for a task gets a suggestion, which the browser test turns into a task form.
      if (input.prompt.includes("Please draft the release notes")) {
        onText("I can do that.");
        return { text: "I can do that.", inputTokens: 1, outputTokens: 1, toolCalls: [{ name: "suggest_task", args: { title: "Draft the release notes", description: "Cover the new features." } }] };
      }
      onText("Here is the finished ");
      await new Promise((resolve) => setTimeout(resolve, 2000));
      onText("release plan.");
      return { text: "Here is the finished release plan.", inputTokens: 1, outputTokens: 1 };
    },
    generate: async ({ prompt }) => {
    // Slow enough for the browser test to see the employee working.
    await new Promise((resolve) => setTimeout(resolve, 6000));
    if (prompt.includes("Carry on with what is left")) return { text: "Carried on after the approval.", inputTokens: 1, outputTokens: 1 };
    if (prompt.startsWith("Task: Learn our style")) {
      return { text: "", toolCalls: [{ name: "propose_memory", args: { notes: [{ content: "The team likes short answers", type: "preference" }] } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Split the launch")) {
      return { text: "", toolCalls: [{ name: "propose_subtasks", args: { subtasks: [{ title: "Draft the announcement" }] } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Report the bug")) {
      return { text: "", toolCalls: [{ name: "propose_github_issue", args: { title: "Login button does nothing", body: "Steps to reproduce" } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Announce the launch")) {
      return { text: "", toolCalls: [{ name: "propose_slack_message", args: { channel: "general", text: "The beta is live. Thank you all!" } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: File the build problem")) {
      return { text: "", toolCalls: [{ name: "propose_gitlab_issue", args: { project: "acme/web", title: "Slow build", description: "It takes ten minutes." } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Tell people the news")) {
      return { text: "", toolCalls: [{ name: "propose_facebook_post", args: { message: "We are open on Sunday." } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Show the new mugs")) {
      return { text: "", toolCalls: [{ name: "propose_instagram_post", args: { imageUrl: "https://example.com/mug.jpg", caption: "New mugs are here" } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Plan the sprint")) {
      return { text: "", toolCalls: [{ name: "propose_linear_issue", args: { team: "ENG", title: "Plan the sprint", description: "List the work for next week." } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Draft the onboarding guide")) {
      return { text: "", toolCalls: [{ name: "propose_notion_page", args: { parent: "11111111-1111-4111-8111-111111111111", title: "Onboarding guide", text: "Welcome to the team." } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Answer the client")) {
      return { text: "", toolCalls: [{ name: "propose_email", args: { to: "sam@client.test", subject: "Your refund", body: "It is on its way." } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Book a meeting")) {
      // Tomorrow, so that the event is on the team calendar page whenever the test runs.
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      return { text: "", toolCalls: [{ name: "propose_calendar_event", args: { title: "Budget talk", start: `${tomorrow}T15:00:00+01:00`, end: `${tomorrow}T16:00:00+01:00`, description: "Prepare the numbers", location: "Room 4" } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Add the new stock")) {
      return { text: "", toolCalls: [{ name: "propose_sheet_change", args: { action: "append", tab: "Items", rows: [["Paper", "9"]] } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Check the shared folder")) {
      return prompt.includes("Result of read_drive_file")
        ? { text: "The policy says refunds take 5 days.", inputTokens: 1, outputTokens: 1 }
        : { text: "", toolCalls: [{ name: "read_drive_file", args: { id: "FILEDOC1AAAAAAA" } }], inputTokens: 1, outputTokens: 1 };
    }
    if (prompt.startsWith("Task: Update the readme")) {
      const call = prompt.includes("Result of github_read_file")
        ? { name: "propose_pull_request", args: { title: "New title", body: "Why", files: [{ path: "README.md", content: "# New title\nKeep this line\n" }] } }
        : { name: "github_read_file", args: { path: "README.md" } };
      return { text: "", toolCalls: [call], inputTokens: 1, outputTokens: 1 };
    }
    return { text: "Here is the finished release plan.", inputTokens: 1, outputTokens: 1 };
  } },
  allowedOrigins: [webOrigin],
  webOrigin,
  platformAdminEmails: (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(","),
});
createServer((req, res) => (req.url === "/test/mail" ? res.end(JSON.stringify(sent)) : app(req, res))).listen(port);
