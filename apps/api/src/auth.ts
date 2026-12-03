import { schema } from "@crew/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";

export interface AuthOptions {
  db: Parameters<typeof drizzleAdapter>[0];
  secret: string;
  baseUrl: string;
  /** Origins of web apps allowed to call the auth endpoints with cookies. */
  trustedOrigins?: string[];
}

export function createAuth({ db, secret, baseUrl, trustedOrigins = [] }: AuthOptions) {
  if (secret.length < 32) throw new Error("BETTER_AUTH_SECRET must be at least 32 characters");
  return betterAuth({
    secret,
    baseURL: baseUrl,
    trustedOrigins,
    database: drizzleAdapter(db, { provider: "pg", schema, usePlural: true }),
    emailAndPassword: { enabled: true, minPasswordLength: 12 },
    advanced: { database: { generateId: "uuid" } },
    telemetry: { enabled: false },
  });
}

export type Auth = ReturnType<typeof createAuth>;
