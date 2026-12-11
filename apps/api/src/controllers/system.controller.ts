// Public answers that need no session: whether the API is up, and which ways of signing in are offered.
import { type Request, type Response } from "express";
import type { SignupMode } from "../app.js";
import type { Auth } from "../config/auth.js";

export function systemController(auth: Auth | undefined, signupMode: SignupMode) {
  // Liveness only: does not check Postgres or Redis yet.
  const getHealth = (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  };

  const getAuthConfig = (_req: Request, res: Response) => {
    // `email`: whether password reset and confirmation emails can be sent.
    // `google`: whether "Sign in with Google" is offered (a super admin entered the Google app).
    const google = !!(auth?.options as { socialProviders?: { google?: unknown } } | undefined)?.socialProviders?.google;
    res.json({ signupMode, email: !!auth?.options.emailAndPassword && "sendResetPassword" in auth.options.emailAndPassword, google });
  };

  return { getHealth, getAuthConfig };
}
