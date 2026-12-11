// Sends unexpected errors to Sentry, once a super admin has entered the project's address (DSN) on the admin page.
// Without it nothing is sent anywhere. Messages are cleaned first: no tokens, passwords or email addresses leave.
// Sentry's own alert rules email the team about new errors.
import { randomUUID } from "node:crypto";
import { schema } from "@uswah/db";
import { eq } from "drizzle-orm";
import type { Vault } from "../utils/vault.js";
import type { Db } from "../utils/db.js";

const { oauthApps: stored } = schema;
export const sealedForSentry = "error-reporting:sentry";

export interface Dsn { key: string; host: string; project: string }
/** Only Sentry's own servers: an address typed by someone must not point this server anywhere else. */
export function parseDsn(text: string): Dsn | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  const project = url.pathname.replace(/^\/+|\/+$/g, "");
  if (url.protocol !== "https:" || url.port || url.password || !/^[A-Za-z0-9]{16,64}$/.test(url.username)) return undefined;
  if (!url.hostname.endsWith(".sentry.io") || !/^[0-9]{1,20}$/.test(project)) return undefined;
  return { key: url.username, host: url.hostname, project };
}

/** Takes out what must not leave the server. */
export function scrub(text: string): string {
  return text
    // A whole connection string or address with a sign-in in it.
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@[^\s]+/gi, "[address with sign-in]")
    // The part of an address after "?" often carries codes and tokens.
    .replace(/(https?:\/\/[^\s?"']+)\?[^\s"')]+/gi, "$1?[removed]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/g, "Bearer [secret]")
    .replace(/\b(glpat-|xox[abposr]-|ya29\.|1\/\/|lin_api_|lin_oauth_|ntn_|secret_|sk-|AIza|ghp_|ghs_|gho_|github_pat_|EAA)[A-Za-z0-9._-]{8,}/g, "[secret]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[secret]")
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+\.[A-Za-z]{2,}/g, "[email]")
    .slice(0, 2_000);
}

/** The lines of a stack trace as Sentry wants them: the newest call last. */
function frames(stack: string | undefined) {
  return (stack ?? "").split("\n").flatMap((line) => {
    const found = /^\s*at (?:(.+?) \()?(.+?):(\d+):(\d+)\)?$/.exec(line);
    return found ? [{ function: found[1] ?? "?", filename: scrub(found[2]), lineno: Number(found[3]), colno: Number(found[4]) }] : [];
  }).slice(0, 40).reverse();
}

export interface ErrorContext {
  /** Which part failed: "api", "worker", "web" or "process". */
  where: string;
  requestId?: string;
  /** The page in the browser, without ids. */
  page?: string;
}

const MAX_PER_MINUTE = 30;
const REMEMBER_DSN_MS = 60_000;

export function createErrorReporter(db: Db, vault: Vault | undefined, fetcher: typeof fetch = fetch) {
  let cached: { dsn: Dsn | undefined; until: number } | undefined;
  let sent: number[] = [];

  async function dsn(): Promise<Dsn | undefined> {
    if (cached && cached.until > Date.now()) return cached.dsn;
    let found: Dsn | undefined;
    if (vault) {
      const [row] = await db.select().from(stored).where(eq(stored.service, "sentry"));
      try {
        found = row ? parseDsn(vault.open(row.clientSecretEncrypted, sealedForSentry)) : undefined;
      } catch {
        found = undefined;
      }
    }
    cached = { dsn: found, until: Date.now() + REMEMBER_DSN_MS };
    return found;
  }

  /** True when Sentry accepted it. Never throws: reporting a problem must not cause another. */
  async function send(error: unknown, context: ErrorContext): Promise<boolean> {
    try {
      const target = await dsn();
      if (!target) return false;
      const now = Date.now();
      sent = sent.filter((at) => at > now - 60_000);
      // A failing loop must not use up the Sentry quota.
      if (sent.length >= MAX_PER_MINUTE) return false;
      sent.push(now);
      const e = error instanceof Error ? error : new Error(String(error));
      const id = randomUUID().replace(/-/g, "");
      const event = {
        event_id: id,
        timestamp: now / 1000,
        platform: context.where === "web" ? "javascript" : "node",
        level: "error",
        environment: process.env.NODE_ENV ?? "development",
        tags: { where: context.where },
        extra: { ...(context.requestId ? { requestId: context.requestId } : {}), ...(context.page ? { page: context.page } : {}) },
        exception: { values: [{ type: e.name.slice(0, 100), value: scrub(e.message), stacktrace: { frames: frames(e.stack) } }] },
      };
      const res = await fetcher(`https://${target.host}/api/${target.project}/envelope/`, {
        method: "POST",
        headers: { "content-type": "application/x-sentry-envelope", "x-sentry-auth": `Sentry sentry_version=7, sentry_key=${target.key}, sentry_client=uswah/1` },
        body: `${JSON.stringify({ event_id: id, sent_at: new Date(now).toISOString() })}\n${JSON.stringify({ type: "event" })}\n${JSON.stringify(event)}\n`,
        signal: AbortSignal.timeout(5_000),
        redirect: "error",
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  return {
    /** Reports in the background. */
    report(error: unknown, context: ErrorContext) {
      void send(error, context);
    },
    send,
    /** Forgets the remembered address, after it was changed. */
    forget() {
      cached = undefined;
    },
  };
}
export type ErrorReporter = ReturnType<typeof createErrorReporter>;
