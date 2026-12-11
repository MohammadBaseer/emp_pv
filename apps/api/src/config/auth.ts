import { schema } from "@uswah/db";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { deleteSessionCookie } from "better-auth/cookies";
import { twoFactor } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import type { Mailer } from "./mailer.js";
import type { Db } from "../organizations.js";

export interface AuthOptions {
  db: Parameters<typeof drizzleAdapter>[0];
  secret: string;
  baseUrl: string;
  /** Origins of web apps allowed to call the auth endpoints with cookies. */
  trustedOrigins?: string[];
  /** Without it there are no password reset or confirmation emails. Links point at the web app. */
  email?: { send: Mailer; webOrigin: string };
  /**
   * With email set up, signing in needs a confirmed address (default). It cannot be required without email, because
   * nobody could confirm. Turned off only by tests of the older behaviour.
   */
  requireVerification?: boolean;
  /** The server's app with Google (entered on the admin page): "Sign in with Google" is offered when given. */
  google?: { clientId: string; clientSecret: string; redirectURI: string };
}

/** How long a password reset link works. */
const RESET_SECONDS = 60 * 60;

export function createAuth({ db, secret, baseUrl, trustedOrigins = [], email, requireVerification = true, google }: AuthOptions) {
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
      // Signing in needs a confirmed address: a new link is sent each time someone tries before confirming.
      requireEmailVerification: !!email && requireVerification,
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
    // Accounts made before this were confirmed by migration 0061, so nobody is locked out.
    ...(email && {
      emailVerification: {
        sendOnSignUp: true,
        sendOnSignIn: true,
        // Opening the link signs the person in.
        autoSignInAfterVerification: true,
        sendVerificationEmail: async ({ user, token }: { user: { email: string }; token: string }) => {
          send(user.email, "Confirm your email for Uswah", [
            "Confirm that this address is yours.",
            `${email.webOrigin}/api/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(`${email.webOrigin}/start`)}`,
            "If you do not have a Uswah account, ignore this email.",
          ]);
        },
      },
    }),
    // Sign in with Google only for people who already have an account (an invitation made it): no new accounts. Google is
    // deliberately not a "trusted provider": linking needs Google to say the address is confirmed, and the Uswah account's
    // own address must be confirmed too, so nobody can take over an address by registering it with Google first.
    ...(google && {
      socialProviders: { google: { clientId: google.clientId, clientSecret: google.clientSecret, redirectURI: google.redirectURI, disableSignUp: true } },
      account: { accountLinking: { enabled: true } },
    }),
    plugins: [
      // An authenticator app (TOTP) and one-time backup codes. Turning it on or off asks for the password.
      twoFactor({ issuer: "Uswah", backupCodeOptions: { amount: 10, length: 10 } }),
    ],
    hooks: {
      // The plugin asks for the code after a password sign-in only. The confirmation link and Google would each open a
      // session without it, so for an account with 2FA they do not sign in: the person uses the password and the code.
      after: createAuthMiddleware(async (ctx) => {
        const path = ctx.path ?? "";
        if (path !== "/verify-email" && !path.startsWith("/callback/")) return;
        const made = ctx.context.newSession;
        if (!made?.user.twoFactorEnabled) return;
        deleteSessionCookie(ctx, true);
        await ctx.context.internalAdapter.deleteSession(made.session.token);
        ctx.context.setNewSession(null);
        throw ctx.redirect(`${email?.webOrigin ?? trustedOrigins[0] ?? ctx.context.baseURL}/login?twofactor=1`);
      }),
    },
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
