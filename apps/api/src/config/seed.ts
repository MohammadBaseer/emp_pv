import type { Auth } from "./auth.js";

/** Creates the account described by SEED_USER_*; does nothing if the email already exists. */
export async function seedUser(auth: Auth, env: Record<string, string | undefined> = process.env) {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`Missing environment variable ${name}`);
    return value;
  };
  const body = { name: required("SEED_USER_NAME"), email: required("SEED_USER_EMAIL"), password: required("SEED_USER_PASSWORD") };
  const context = await auth.$context;
  if (await context.internalAdapter.findUserByEmail(body.email.toLowerCase())) return "exists" as const;
  await auth.api.signUpEmail({ body });
  // The account is the owner's own, made on purpose by whoever runs the server.
  await context.internalAdapter.updateUserByEmail(body.email.toLowerCase(), { emailVerified: true });
  return "created" as const;
}
