import { schema } from "@uswah/db";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import type { Mailer } from "./mailer.js";
import type { Db } from "./organizations.js";

export interface AuthOptions {
  db: Parameters<typeof drizzleAdapter>[0];
  secret: string;
  baseUrl: string;
  /** Origins of web apps allowed to call the auth endpoints with cookies. */
  trustedOrigins?: string[];
  /** Without it there are no password reset or confirmation emails. Links point at the web app. */
  email?: { send: Mailer; webOrigin: string };
}

/** How long a password reset link works. */
const RESET_SECONDS = 60 * 60;

export function createAuth({ db, secret, baseUrl, trustedOrigins = [], email }: AuthOptions) {
  // Not awaited: how long a request takes must not tell whether the address has an account.
  // The message holds a secret link, so it is never logged.
  const send = (to: string, subject: string, lines: string[]) => {
    void email!.send({ to, subject, text: lines.join("\n\n") }).catch((error: Error) => console.error(`Email "${subject}" could not be sent:`, error.message));
  };
  if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
  return betterAuth({
    secret,
    baseURL: baseUrl,
    trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", schema, usePlural: true }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      ...(email && {
        resetPasswordTokenExpiresIn: RESET_SECONDS,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: async ({ user, token }: { user: { email: string }; token: string }) => {
          send(user.email, "Reset your Uswah password", [
            "Someone asked to reset the password of your Uswah account.",
            `Choose a new password: ${email.webOrigin}/reset-password?token=${encodeURIComponent(token)}`,
            "The link works once, for one hour. If you did not ask for it, ignore this email: your password stays the same.",
          ]);
        },
        // Opening the link proved that the person reads this address.
        onPasswordReset: async ({ user }: { user: { id: string } }) => {
          await (db as Db).update(schema.users).set({ emailVerified: true }).where(eq(schema.users.id, user.id));
        },
      }),
    },
    // Confirming an address is offered, not required: accounts made before this would be locked out.
    ...(email && {
      emailVerification: {
        sendOnSignUp: true,
        sendVerificationEmail: async ({ user, token }: { user: { email: string }; token: string }) => {
          send(user.email, "Confirm your email for Uswah", [
            "Confirm that this address is yours.",
            `${email.webOrigin}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(`${email.webOrigin}/start`)}`,
            "If you do not have a Uswah account, ignore this email.",
          ]);
        },
      },
    }),
    advanced: { database: { generateId: "uuid" } },
    telemetry: { enabled: false },
    databaseHooks: {
      session: {
        create: {
          // A disabled account gets no new session. Runs after the password was checked, so it reveals nothing to a stranger.
          before: async (session) => {
            const [user] = await (db as Db).select({ disabledAt: schema.users.disabledAt }).from(schema.users).where(eq(schema.users.id, session.userId));
            if (user?.disabledAt) throw new APIError("FORBIDDEN", { code: "ACCOUNT_DISABLED", message: "This account is disabled" });
          },
        },
      },
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
