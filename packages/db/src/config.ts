import { readFileSync } from "node:fs";
import type { ConnectionOptions } from "node:tls";

export function databaseConfig(env: Record<string, string | undefined> = process.env) {
  const required = (name: string) => {
    const value = env[name];
    if (!value) throw new Error(`Missing environment variable ${name}`);
    return value;
  };
  return {
    host: required("DATABASE_HOST"),
    port: Number(env.DATABASE_PORT ?? 5432),
    database: required("DATABASE_NAME"),
    user: required("DATABASE_USER"),
    password: required("DATABASE_PASSWORD"),
    ssl: sslConfig(env),
  };
}

// TLS stays on unless explicitly disabled, and the certificate is always verified.
function sslConfig(env: Record<string, string | undefined>): ConnectionOptions | false {
  if (env.DATABASE_SSL === "false") return false;
  const options: ConnectionOptions = { rejectUnauthorized: true };
  if (env.DATABASE_SSL_CA) {
    // Private CA (like sslmode=verify-ca): the certificate must be signed by this CA, but its
    // host name is not compared, since such certificates rarely name the public address.
    options.ca = readFileSync(env.DATABASE_SSL_CA, "utf8");
    options.checkServerIdentity = () => undefined;
  }
  return options;
}
