import { databaseConfig } from "@uswah/db";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { runEvals } from "./evals/harness.js";
import { createGeminiEmbedder } from "./config/embeddings.js";
import { createGemini } from "./config/llm.js";
import { createGmailMailer } from "./config/mailer.js";
import { createApp, SIGNUP_MODES, type SignupMode } from "./app.js";
import { createAuth } from "./config/auth.js";
import { createAuthHolder } from "./config/auth-holder.js";
import { createVault } from "./utils/vault.js";
import { createOAuthApps } from "./config/oauth-apps.js";
import { DAY_MS } from "./config/approval-timing.js";
import { DEFAULT_RATE_LIMITS } from "./middleware/rate-limit.js";

const port = Number(process.env.PORT ?? 4000);
const pool = new pg.Pool(databaseConfig());
// Prefer the restricted account (packages/db/sql/app-role.sql); migrations keep using DATABASE_USER.
if (process.env.DATABASE_APP_USER) {
  pool.options.user = process.env.DATABASE_APP_USER;
  pool.options.password = process.env.DATABASE_APP_PASSWORD;
}
const db = drizzle(pool);
const { rows } = await pool.query("select rolsuper or rolbypassrls as unsafe from pg_roles where rolname = current_user");
if (rows[0]?.unsafe) {
  const message = "The database account bypasses row-level security. See packages/db/sql/app-role.sql.";
  if (process.env.NODE_ENV === "production") throw new Error(message);
  console.warn(`WARNING: ${message}`);
}

const webOrigin = process.env.WEB_ORIGIN ?? "http://localhost:3000";
const baseUrl = process.env.BETTER_AUTH_URL ?? `http://localhost:${port}`;
const { EMAIL_USER, EMAIL_PASS } = process.env;
if (!EMAIL_USER !== !EMAIL_PASS) console.warn("WARNING: email is off; set both EMAIL_USER and EMAIL_PASS");
const mailer = EMAIL_USER && EMAIL_PASS ? createGmailMailer(EMAIL_USER, EMAIL_PASS) : undefined;
// "Sign in with Google" uses the Google app a super admin entered on the admin page; it comes and goes without a restart.
const secret = process.env.BETTER_AUTH_SECRET ?? "";
const googleApp = createOAuthApps(db, secret ? createVault(secret) : undefined);
const holder = createAuthHolder(
  (google: { clientId: string; clientSecret: string } | undefined) => createAuth({
    email: mailer && { send: mailer, webOrigin },
    db,
    secret,
    baseUrl,
    trustedOrigins: [webOrigin],
    // Google sends the browser back through the web address, so the session cookie lands on the web app.
    google: google && { ...google, redirectURI: `${webOrigin}/api/auth/callback/google` },
  }),
  () => googleApp.get("google"),
);
await holder.refresh();
const auth = holder.auth;

const signupMode = (process.env.SIGNUP_MODE ?? "invite_only") as SignupMode;
if (!SIGNUP_MODES.includes(signupMode)) throw new Error(`SIGNUP_MODE must be one of: ${SIGNUP_MODES.join(", ")}`);
const platformAdminEmails = (process.env.PLATFORM_ADMIN_EMAILS ?? "").split(",");

const dailyRunLimit = process.env.DAILY_RUN_LIMIT ? Number(process.env.DAILY_RUN_LIMIT) : undefined;
if (dailyRunLimit !== undefined && !(Number.isInteger(dailyRunLimit) && dailyRunLimit >= 0)) throw new Error("DAILY_RUN_LIMIT must be a whole number, 0 or more");

// Days a request waits for a person before a reminder email, and before it expires. 0 turns a step off.
const days = (name: string, fallback: number) => {
  const value = process.env[name] ? Number(process.env[name]) : fallback;
  if (!(Number.isFinite(value) && value >= 0)) throw new Error(`${name} must be a number of days, 0 or more`);
  return value * DAY_MS;
};
const approvalTiming = { remindAfterMs: days("APPROVAL_REMIND_DAYS", 2), expireAfterMs: days("APPROVAL_EXPIRE_DAYS", 7) };

const apiKey = process.env.GEMINI_API_KEY;
// Search by meaning uses the same key. EMBEDDINGS=off keeps search to words only.
const embedder = apiKey && process.env.EMBEDDINGS !== "off" ? createGeminiEmbedder({ apiKey, model: process.env.GEMINI_EMBEDDING_MODEL || undefined }) : undefined;

const rateLimits = { perMinute: Number(process.env.RATE_LIMIT_PER_MINUTE) || DEFAULT_RATE_LIMITS.perMinute, heavyPerMinute: Number(process.env.RATE_LIMIT_HEAVY_PER_MINUTE) || DEFAULT_RATE_LIMITS.heavyPerMinute };
// Coolify's proxy sits in front, so the real address is the one it forwards.
const app = createApp({ selfCheck: true, rateLimits, trustProxy: Number(process.env.TRUST_PROXY ?? 1), onGoogleAppChanged: holder.refresh, embedder, approvalTiming, evalRunner: runEvals, mailer, secret: process.env.BETTER_AUTH_SECRET, dailyRunLimit, llm: process.env.GEMINI_API_KEY ? createGemini({ apiKey: process.env.GEMINI_API_KEY, model: process.env.GEMINI_MODEL || undefined }) : undefined, auth, db, allowedOrigins: [webOrigin, baseUrl], signupMode, platformAdminEmails, webOrigin });
// Picks up runs that were waiting or interrupted when the API last stopped.
app.locals.worker?.start();
const server = app.listen(port, (error?: Error) => {
  if (error) throw error;
  console.log(`API listening on http://localhost:${port}`);
});

// A crash is reported before the process ends; Coolify then starts it again.
process.on("uncaughtException", (error) => {
  console.error("Crash", error);
  const end = () => process.exit(1);
  void (app.locals.reporter?.send(error, { where: "process" }) ?? Promise.resolve()).then(end, end);
});
process.on("unhandledRejection", (error) => {
  console.error("Unhandled rejection", error);
  app.locals.reporter?.report(error, { where: "process" });
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => server.close(() => void pool.end()));
}
