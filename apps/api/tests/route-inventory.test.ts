// Every route of the API is listed in routes.manifest.json, and every route behind sign-in refuses a request with no session.
// A new route fails this test until it is added to the manifest (regenerate with UPDATE_ROUTES=1 and review the diff).
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm: { model: "fake", generate: async () => ({ text: "", inputTokens: 0, outputTokens: 0 }) }, dailyRunLimit: 100 });
const manifestFile = fileURLToPath(new URL("./routes.manifest.json", import.meta.url));

afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

type Layer = { name: string; rawPath?: string; matchers?: unknown; route?: { path: string; methods: Record<string, boolean> }; handle: { stack?: Layer[] }; slash?: boolean };

/** Every "METHOD /path" mounted under a router, following nested routers. */
function routesOf(stack: Layer[], prefix = ""): string[] {
  const found: string[] = [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods)) found.push(`${method.toUpperCase()} ${prefix}${layer.route.path}`);
    } else if (layer.name === "router" && layer.handle.stack) {
      found.push(...routesOf(layer.handle.stack, prefix));
    }
  }
  return found;
}

const api = app.locals.api as { stack: Layer[] };
const actual = [...new Set(routesOf(api.stack))].sort();
// Routes the API serves without a session (invitation links and the like are mounted outside `api`, so the list is small).
const mount = /^\/(me|orgs|admin|client-errors|github|google|slack|linear|notion)(\/|$)/;

describe("route inventory", () => {
  it("lists every route in routes.manifest.json", () => {
    if (process.env.UPDATE_ROUTES === "1") writeFileSync(manifestFile, `${JSON.stringify({ routes: actual }, null, 2)}\n`);
    const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as { routes: string[] };
    expect(actual, "a route was added or removed: run with UPDATE_ROUTES=1 and review the change").toEqual(manifest.routes);
  });

  it("only serves paths the mount rule lets through", () => {
    const outside = actual.filter((route) => !mount.test(route.split(" ")[1]!.replace(/:[A-Za-z]+/g, "x")));
    expect(outside, "these routes are unreachable: add their first segment to the regex in app.ts").toEqual([]);
  });

  it("refuses every request without a session", async () => {
    const open: string[] = [];
    for (const route of actual) {
      const [method, pattern] = route.split(" ") as [string, string];
      const url = `/api/v1${pattern.replace(/:[A-Za-z]+/g, "00000000-0000-0000-0000-000000000000")}`;
      const res = await request(app)[method.toLowerCase() as "get"](url).set("origin", origin);
      if (res.status !== 401) open.push(`${route} -> ${res.status}`);
    }
    expect(open).toEqual([]);
  });
});
