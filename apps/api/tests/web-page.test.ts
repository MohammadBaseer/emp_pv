// Web pages as knowledge: the address guard, the text taken from a page, and the route.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import { fetchPage, isPublicAddress, PageError, textOfHtml, type PageFetcher } from "../src/integrations/web-page.js";

describe("address guard", () => {
  it("lets only public addresses through", () => {
    for (const ok of ["8.8.8.8", "93.184.216.34", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"]) expect(isPublicAddress(ok), ok).toBe(true);
    for (const bad of [
      "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:169.254.169.254", "::127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::1", "2001:db8::1",
      "localhost", "not an address", "1.2.3", "999.1.1.1", "1:2:3:4:5:6:7:8:9",
    ]) expect(isPublicAddress(bad), bad).toBe(false);
  });
});

describe("text of a page", () => {
  it("keeps what a person would read", () => {
    const { title, text } = textOfHtml(`<html><head><title> Our &amp; Their   Guide </title><style>p{color:red}</style></head><body>
      <nav>Menu Home</nav><script>alert("x")</script><main><h1>Refunds</h1><p>Take <b>5</b> days&nbsp;at most.</p><ul><li>One</li><li>Two &#233;</li></ul></main><footer>Copyright</footer></body></html>`);
    expect(title).toBe("Our & Their Guide");
    expect(text).toBe("Refunds\n\nTake 5 days at most.\n\nOne\n\nTwo é");
    expect(text).not.toMatch(/Menu|alert|Copyright|color/);
  });
});

describe("reading a page", () => {
  const pages: Record<string, { status?: number; type?: string; body?: string; location?: string }> = {
    "/ok": { body: "<title>Handbook</title><body><p>We ship on Fridays.</p></body>" },
    "/text": { type: "text/plain; charset=utf-8", body: "Plain words" },
    "/pdf": { type: "application/pdf", body: "%PDF" },
    "/missing": { status: 404, body: "no" },
    "/empty": { body: "<body><script>1</script></body>" },
    "/go": { status: 302, location: "/ok" },
    "/loop": { status: 302, location: "/loop" },
    "/big": { body: "x".repeat(2 * 1024 * 1024 + 10) },
  };
  const server = http.createServer((req, res) => {
    const page = pages[req.url ?? ""] ?? { status: 404 };
    res.writeHead(page.status ?? 200, { "content-type": page.type ?? "text/html", ...(page.location ? { location: page.location } : {}) });
    res.end(page.body ?? "");
  });
  let base = "";
  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => { server.close(); });
  const read = (path: string) => fetchPage(base + path, { allowPrivate: true });

  it("returns the title and the text", async () => {
    expect(await read("/ok")).toEqual({ title: "Handbook", content: "We ship on Fridays." });
    expect(await read("/text")).toEqual({ title: "127.0.0.1", content: "Plain words" });
    expect(await read("/go")).toMatchObject({ title: "Handbook" });
  });

  it("says why a page cannot be used", async () => {
    await expect(read("/pdf")).rejects.toThrow(/PDF/);
    await expect(read("/missing")).rejects.toThrow("status 404");
    await expect(read("/empty")).rejects.toThrow(/no text/);
    await expect(read("/loop")).rejects.toThrow(/too many times/);
    await expect(read("/big")).rejects.toThrow(/2 MB/);
  });

  it("never reaches the server's own network", async () => {
    // Without the test switch the same local server is refused, by number and by name.
    await expect(fetchPage(`${base}/ok`)).rejects.toBeInstanceOf(PageError);
    await expect(fetchPage("http://127.0.0.1/ok")).rejects.toThrow("not allowed");
    await expect(fetchPage("http://[::1]/ok")).rejects.toThrow("not allowed");
    await expect(fetchPage("http://169.254.169.254/latest/meta-data")).rejects.toThrow("not allowed");
    await expect(fetchPage("http://localhost/ok")).rejects.toBeInstanceOf(PageError);
    await expect(fetchPage("http://example.com:8080/")).rejects.toThrow("ports");
    await expect(fetchPage("http://user:pass@example.com/")).rejects.toThrow("user name");
    await expect(fetchPage("file:///etc/passwd")).rejects.toThrow("http and https");
    await expect(fetchPage("ftp://example.com/")).rejects.toThrow("http and https");
    await expect(fetchPage("nonsense")).rejects.toThrow("not a web address");
  });
});

describe("the route", () => {
  const client = new PGlite({ extensions: { citext } });
  const db = drizzle(client);
  const origin = "http://localhost:4000";
  const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
  const pageFetcher = vi.fn<PageFetcher>(async (url) => {
    if (url.includes("bad")) throw new PageError("The page answered with status 404.");
    if (url.includes("crash")) throw new Error("secret internal detail");
    return { title: "T".repeat(300), content: "x".repeat(150_000) };
  });
  const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", pageFetcher });
  const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
  beforeAll(async () => {
    await migrate(db, { migrationsFolder: path("migrations") });
    await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
    await client.exec("SET ROLE uswah_app");
  });
  afterAll(async () => { await client.close(); });
  const signedIn = async (name: string) => {
    const agent = request.agent(app);
    await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    return agent;
  };

  it("reads for members only, saves nothing, and stays within the organization", async () => {
    const alice = await signedIn("alice");
    const eve = await signedIn("eve");
    const viewer = await signedIn("viewer");
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) select $1, id, 'viewer' from users where email = 'viewer@example.test'", [org.split("/").pop()]);
    await client.exec("SET ROLE uswah_app");
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const url = `${org}/projects/${project}/documents/from-url`;

    const page = (await alice.post(url).send({ url: "https://example.com/guide" }).expect(200)).body;
    expect(page.title).toHaveLength(200);
    expect(page.content).toHaveLength(100_000);
    expect((await alice.get(`${org}/projects/${project}/documents`)).body.data).toEqual([]);

    const refused = (await alice.post(url).send({ url: "https://example.com/bad" }).expect(422)).body.error;
    expect(refused).toMatchObject({ code: "page_unreadable", message: "The page answered with status 404." });
    expect((await alice.post(url).send({ url: "https://example.com/crash" }).expect(422)).body.error.message).toBe("The page could not be read.");
    await alice.post(url).send({}).expect(400);
    await alice.post(url).send({ url: "https://example.com", extra: 1 }).expect(400);
    await alice.post(url).send({ url: "" }).expect(400);

    pageFetcher.mockClear();
    await viewer.post(url).send({ url: "https://example.com/guide" }).expect(403);
    // Not a member of that organization, and a project of another one.
    await eve.post(url).send({ url: "https://example.com/guide" }).expect(404);
    await eve.post(`${other}/projects/${project}/documents/from-url`).send({ url: "https://example.com/guide" }).expect(404);
    await request(app).post(url).send({ url: "https://example.com/guide" }).expect(401);
    expect(pageFetcher).not.toHaveBeenCalled();
  });
});
