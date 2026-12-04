import { schema } from "@crew/db";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import type { Db } from "./organizations.js";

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
