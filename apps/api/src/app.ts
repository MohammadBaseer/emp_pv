import { randomUUID } from "node:crypto";
import { toNodeHandler } from "better-auth/node";
import express, { type ErrorRequestHandler } from "express";
import { activityRoutes } from "./routes/activity.routes.js";
import type { Auth } from "./config/auth.js";
import { approvalRoutes } from "./routes/approvals.routes.js";
import { chatRoutes } from "./routes/chat.routes.js";
import { knowledgeRoutes } from "./routes/knowledge.routes.js";
import { fetchPage, type PageFetcher } from "./integrations/web-page.js";
import { createGitHub } from "./integrations/github.js";
import { githubRoutes } from "./routes/github.routes.js";
import { createVault } from "./utils/vault.js";
import { createState } from "./utils/state.js";
import { githubAppRoutes } from "./routes/github-app.routes.js";
import { type GitHubAppConfig } from "./integrations/github-app.js";
import { appProvider } from "./services/github-setup.service.js";
import { githubSetupRoutes } from "./routes/github-setup.routes.js";
import { taskRoutes } from "./routes/tasks.routes.js";
import { evalRoutes } from "./routes/evals.routes.js";
import type { EvalRunner } from "./evals/harness.js";
import type { Llm } from "./config/llm.js";
import { createRunStarter } from "./services/runs.service.js";
import { runRoutes } from "./routes/runs.routes.js";
import type { Embedder } from "./config/embeddings.js";
import { DEFAULT_APPROVAL_TIMING, type ApprovalTiming } from "./config/approval-timing.js";
import { createWorker, type Worker } from "./jobs/worker.js";
import { githubCodeTool } from "./tools/github-code.js";
import { githubIssueTool } from "./tools/github-issue.js";
import { slackTool } from "./tools/slack.js";
import { createSlack } from "./integrations/slack.js";
import { slackRoutes } from "./routes/slack.routes.js";
import { integrationRoutes } from "./routes/integrations.routes.js";
import type { OAuthApp } from "./config/oauth.js";
import { linearTool } from "./tools/linear.js";
import { createLinear } from "./integrations/linear.js";
import { linearRoutes } from "./routes/linear.routes.js";
import { createGitLab } from "./integrations/gitlab.js";
import { gitlabRoutes } from "./routes/gitlab.routes.js";
import { gitlabTool } from "./tools/gitlab.js";
import { createMeta } from "./integrations/meta.js";
import { metaRoutes } from "./routes/meta.routes.js";
import { securityHeaders } from "./middleware/security-headers.js";
import { createErrorReporter } from "./services/error-reporter.service.js";
import { errorReportingRoutes } from "./routes/error-reporting.routes.js";
import { refineRoutes } from "./routes/refine.routes.js";
import { feedbackRoutes } from "./routes/feedback.routes.js";
import { teamCalendarRoutes } from "./routes/team-calendar.routes.js";
import { sprintRoutes } from "./routes/sprints.routes.js";
import { attachmentRoutes } from "./routes/attachments.routes.js";
import { facebookTool, instagramTool } from "./tools/meta.js";
import { notionTool } from "./tools/notion.js";
import { createNotion } from "./integrations/notion.js";
import { notionRoutes } from "./routes/notion.routes.js";
import { gmailTool } from "./tools/gmail.js";
import { calendarTool } from "./tools/calendar.js";
import { driveTool } from "./tools/drive.js";
import { sheetsTool } from "./tools/sheets.js";
import { createSheets } from "./integrations/sheets.js";
import { createGoogle } from "./integrations/google-api.js";
import { createCalendar } from "./integrations/calendar.js";
import { createDrive } from "./integrations/drive.js";
import { createGmail } from "./integrations/gmail.js";
import { createOAuthApps, type OAuthService } from "./config/oauth-apps.js";
import { oauthAppRoutes } from "./routes/oauth-apps.routes.js";
import { webPagesTool } from "./tools/web-pages.js";
import { memoryTool } from "./tools/memory.js";
import { createToolRegistry } from "./tools/registry.js";
import { subtasksTool } from "./tools/subtasks.js";
import { DEFAULT_DAILY_RUN_LIMIT } from "./services/usage.service.js";
import { usageRoutes } from "./routes/usage.routes.js";
import { modelRoutes } from "./routes/models.routes.js";
import { employeeRoutes } from "./routes/employees.routes.js";
import { memoryRoutes } from "./routes/memories.routes.js";
import { checkOrigin, requireUser } from "./middleware/auth.js";
import { sendError } from "./utils/http.js";
import { jobDescriptionRoutes } from "./routes/job-descriptions.routes.js";
import type { Mailer } from "./config/mailer.js";
import { inboxRoutes } from "./routes/inbox.routes.js";
import { questionTool } from "./tools/question.js";
import { createRecurringSweep } from "./jobs/recurring-tasks.js";
import { recurringRoutes } from "./routes/recurring.routes.js";
import { createRateLimits, type RateLimitOptions } from "./middleware/rate-limit.js";
import { createPlatform } from "./services/platform.service.js";
import { platformRoutes } from "./routes/platform.routes.js";
import { invitationRoutes } from "./routes/invitations.routes.js";
import { publicInvitationRoutes } from "./routes/public-invitations.routes.js";
import { orgDashboardRoutes } from "./routes/org-dashboard.routes.js";
import { platformDashboardRoutes } from "./routes/platform-dashboard.routes.js";
import { suspensionRoutes } from "./routes/suspension.routes.js";
import { memberRoutes } from "./routes/members.routes.js";
import { notificationRoutes } from "./routes/notifications.routes.js";
import { listMemberships } from "./models/organizations.model.js";
import { organizationRoutes } from "./routes/organizations.routes.js";
import { type Db } from "./utils/db.js";

export interface AppOptions {
  auth?: Auth;
  db?: Db;
  /** Model behind agent runs; without it, starting a run is refused. */
  llm?: Llm;
  /** Each answer is checked against the job description before a person sees it (one more model call per run). */
  selfCheck?: boolean;
  /** Runs the evals started from /admin. Passed in, because it builds an app of its own. */
  evalRunner?: EvalRunner;
  /** Agent runs each organization may start per UTC day. */
  dailyRunLimit?: number;
  retryDelaysMs?: number[];
  /** For tests: the apps with Google, Slack, Linear and Notion. Normally a super admin enters them on the admin page (stored in the database). */
  oauthApps?: Partial<Record<OAuthService, OAuthApp>>;
  /** Replaces fetch for Slack, so that tests and the browser tests do not reach slack.com. */
  slackFetch?: typeof fetch;
  /** Replaces fetch for Linear, for the same reason. */
  linearFetch?: typeof fetch;
  /** Replaces fetch for GitLab, for the same reason. */
  gitlabFetch?: typeof fetch;
  /** Replaces fetch for Facebook and Instagram, for the same reason. */
  metaFetch?: typeof fetch;
  /** Replaces fetch for Sentry, for the same reason. */
  sentryFetch?: typeof fetch;
  /** Replaces fetch for Notion, for the same reason. */
  notionFetch?: typeof fetch;
  /** Replaces fetch for Google, for the same reason. */
  googleFetch?: typeof fetch;
  /** Called after the Google app is entered or removed, so that "Sign in with Google" follows without a restart. */
  onGoogleAppChanged?: () => Promise<void>;
  /** Search by meaning for documents and notes; without it, search uses words only. */
  embedder?: Embedder;
  /** How long a request may wait for a person before a reminder email and before it expires. */
  approvalTiming?: ApprovalTiming;
  /** Server secret that encrypts integration tokens; without it, tools cannot be connected. */
  secret?: string;
  /** Enables "Connect GitHub"; without it only pasted tokens work. */
  githubApp?: GitHubAppConfig;
  /** Replaced in tests. */
  githubFetch?: typeof fetch;
  /** Origins allowed to make changing requests. */
  allowedOrigins?: string[];
  /**
   * "invite_only" (default): people join through invitations; the public sign-up endpoint is closed.
   * "open": anyone can create an account (phase 2, once billing and usage limits exist).
   */
  signupMode?: SignupMode;
  /** Emails of platform administrators (case-insensitive). */
  platformAdminEmails?: string[];
  /** Web app origin, used in invitation links. */
  webOrigin?: string;
  /** Sends invitations and approval notices by email when given. */
  mailer?: Mailer;
  /** Reads the text of a web page for the Knowledge page; tests give their own. */
  pageFetcher?: PageFetcher;
  /** Limits per address. Off unless given: the server turns it on; most tests would trip it. */
  rateLimits?: RateLimitOptions;
  /** How many proxies sit in front of the API (Coolify's makes it 1), so that the real address is counted. */
  trustProxy?: number;
}

export const SIGNUP_MODES = ["invite_only", "open"] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

export function createApp({
  auth, db, rateLimits, trustProxy, llm, selfCheck, evalRunner, dailyRunLimit = DEFAULT_DAILY_RUN_LIMIT, retryDelaysMs, embedder, approvalTiming = DEFAULT_APPROVAL_TIMING, secret, githubApp, githubFetch, slackFetch, linearFetch, gitlabFetch, metaFetch, sentryFetch, notionFetch, oauthApps, googleFetch, onGoogleAppChanged, allowedOrigins = [], signupMode = "invite_only", platformAdminEmails = [], webOrigin = "http://localhost:3000", mailer, pageFetcher = fetchPage,
}: AppOptions = {}) {
  const adminEmails = platformAdminEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  const app = express();
  app.disable("x-powered-by");
  if (trustProxy) app.set("trust proxy", trustProxy);

  app.use(securityHeaders);
  app.use((_req, res, next) => {
    res.locals.requestId = randomUUID();
    res.setHeader("X-Request-Id", res.locals.requestId);
    next();
  });
  // Closed before Better Auth sees it. Invitations create accounts server-side instead.
  if (auth && signupMode === "invite_only") {
    app.all("/api/auth/sign-up/*splat", (_req, res) => sendError(res, 403, "signup_closed", "Sign-up is by invitation only"));
  }
  // Better Auth reads the raw body, so it is mounted before express.json().
  // Looked up on every request, because the auth instance changes when the Google app is entered or removed.
  if (auth) app.all("/api/auth/*splat", (req, res) => toNodeHandler(auth)(req, res));
  app.use(express.json());
  // Everything below is the JSON API (the auth routes above have their own limits).
  if (rateLimits) app.use("/api/v1", ...createRateLimits(rateLimits));

  // Liveness only: does not check Postgres or Redis yet.
  app.get("/api/v1/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  // Public: lets the web app show or hide its sign-up page.
  app.get("/api/v1/auth-config", (_req, res) => {
    // `email`: whether password reset and confirmation emails can be sent.
    // `google`: whether "Sign in with Google" is offered (a super admin entered the Google app).
    const google = !!(auth?.options as { socialProviders?: { google?: unknown } } | undefined)?.socialProviders?.google;
    res.json({ signupMode, email: !!auth?.options.emailAndPassword && "sendResetPassword" in auth.options.emailAndPassword, google });
  });

  if (auth && db) {
    app.use("/api/v1", checkOrigin(allowedOrigins), publicInvitationRoutes(db, { auth }));

    const platform = createPlatform(db, adminEmails);
    const api = express.Router();
    api.use(checkOrigin(allowedOrigins), requireUser(auth));
    api.get("/me", async (_req, res) => {
      const { id, email, name, emailVerified, twoFactorEnabled } = res.locals.user;
      const platformRole = await platform.roleOf({ id, email });
      res.json({ id, email, name, emailVerified, twoFactorEnabled: !!twoFactorEnabled, isPlatformAdmin: !!platformRole, platformRole: platformRole ?? null, organizations: await listMemberships(db, id) });
    });
    api.use(organizationRoutes(db));
    api.use(memberRoutes(db));
    api.use(notificationRoutes(db, !!mailer));
    api.use(inboxRoutes(db));
    api.use(orgDashboardRoutes(db, dailyRunLimit));
    api.use(activityRoutes(db));
    api.use(employeeRoutes(db));
    api.use(memoryRoutes(db));
    api.use(knowledgeRoutes(db, pageFetcher));
    api.use(jobDescriptionRoutes(db));
    api.use(refineRoutes(db, llm));
    api.use(feedbackRoutes(db));
    api.use(teamCalendarRoutes(db));
    api.use(sprintRoutes(db));
    api.use(attachmentRoutes(db));
    api.use(taskRoutes(db));
    api.use(recurringRoutes(db));
    const github = createGitHub(githubFetch);
    const vault = secret ? createVault(secret) : undefined;
    const provider = appProvider(db, vault, github, githubFetch, secret ? githubApp : undefined);
    const state = secret ? createState(secret) : undefined;
    const apps = createOAuthApps(db, vault, oauthApps);
    const slack = createSlack(slackFetch, apps.lookup("slack"));
    const linear = createLinear(linearFetch, apps.lookup("linear"));
    const gitlab = createGitLab(gitlabFetch);
    const meta = createMeta(metaFetch);
    const notion = createNotion(notionFetch, apps.lookup("notion"));
    const gmail = createGmail(apps.lookup("google"), googleFetch);
    // Calendar and Drive use the same Google app as Gmail and their own small client.
    const google = createGoogle(apps.lookup("google"), googleFetch);
    const calendar = createCalendar(google);
    const drive = createDrive(google);
    const sheets = createSheets(google);
    // Every tool an employee can use. A new one is added here; the order is the order the model sees.
    const tools = createToolRegistry([subtasksTool, memoryTool, githubIssueTool({ db, github, appProvider: provider }), githubCodeTool({ db, github, appProvider: provider }), webPagesTool({ db, readPage: pageFetcher }), slackTool({ db, slack, vault }), linearTool({ db, linear, vault }), gitlabTool({ db, gitlab, vault }), facebookTool({ db, meta, vault }), instagramTool({ db, meta, vault }), notionTool({ db, notion, vault }), gmailTool({ db, gmail, vault }), calendarTool({ db, google, calendar, vault }), driveTool({ db, google, drive, vault }), sheetsTool({ db, google, sheets, vault }), questionTool]);
    // The server calls start() on this; without that it only works when woken by a new run.
    const startRun = llm && createRunStarter({ registry: tools, llm, dailyRunLimit, embedder });
    const worker: Worker | undefined = llm && createWorker(db, llm, tools, { selfCheck, retryDelaysMs, approvalTiming, email: mailer && { send: mailer, webOrigin }, schedule: createRecurringSweep(db, startRun, () => app.locals.worker?.wake()), onError: (error) => app.locals.reporter?.report(error, { where: "worker" }) });
    app.locals.worker = worker;
    api.use(runRoutes(db, tools, llm, dailyRunLimit, worker, embedder));
    api.use(chatRoutes(db, llm, dailyRunLimit, embedder));
    api.use(githubRoutes(db, provider));
    api.use(slackRoutes(db, vault, slack, state, webOrigin));
    api.use(linearRoutes(db, vault, linear, state, webOrigin));
    api.use(gitlabRoutes(db, vault, gitlab));
    api.use(metaRoutes(db, vault, meta));
    api.use(notionRoutes(db, vault, notion, state, webOrigin));
    api.use(integrationRoutes(db, vault, google, drive, state, { callback: `${webOrigin}/api/v1/google/callback`, web: webOrigin }, sheets));
    api.use(githubAppRoutes(db, provider, state, { callback: `${webOrigin}/api/v1/github/callback`, web: webOrigin }));
    api.use(oauthAppRoutes(db, vault, platform, apps, webOrigin, onGoogleAppChanged));
    const reporter = createErrorReporter(db, vault, sentryFetch);
    app.locals.reporter = reporter;
    api.use(errorReportingRoutes(db, vault, platform, reporter));
    api.use(githubSetupRoutes(db, { provider, vault, state, fetcher: githubFetch, web: webOrigin, platform }));
    api.use(approvalRoutes(db, tools, approvalTiming));
    api.use(usageRoutes(db, dailyRunLimit));
    api.use(modelRoutes(db, llm));
    api.use(invitationRoutes(db, { auth, webOrigin, platform, mailer }));
    api.use(platformRoutes(db, platform));
    api.use(evalRoutes(db, platform, llm, evalRunner));
    api.use(suspensionRoutes(db, platform));
    api.use(platformDashboardRoutes(db, platform, {
      signupMode, dailyRunLimit, model: llm?.model ?? null, email: !!mailer, githubReady: async () => !!(await provider()),
    }));
    app.locals.api = api; // read by tests/route-inventory.test.ts
    // Unknown paths skip this router (and its sign-in check) so they still return 404.
    app.use("/api/v1", (req, res, next) => (/^\/(me|orgs|admin|client-errors|github|google|slack|linear|notion)(\/|$)/.test(req.path) ? api(req, res, next) : next()));
  }
  app.use((_req, res) => {
    res.status(404).json({ error: { code: "not_found", message: "Route not found", requestId: res.locals.requestId } });
  });

  // Error shape from docs/11-api-endpoints.md.
  const onError: ErrorRequestHandler = (err, _req, res, next) => {
    if (res.headersSent) return next(err);
    const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) {
      console.error(res.locals.requestId, err);
      app.locals.reporter?.report(err, { where: "api", requestId: res.locals.requestId });
    }
    res.status(status).json({
      error: {
        code: status === 500 ? "internal_error" : "bad_request",
        message: status === 500 ? "Something went wrong" : "Invalid request",
        requestId: res.locals.requestId,
      },
    });
  };
  app.use(onError);

  return app;
}
