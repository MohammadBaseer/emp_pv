// Daily and weekly reports: counted from the project's data, kept per project, closed to other organizations, and made by themselves.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createAuth } from "../src/config/auth.js";
import { createReportSweep } from "../src/jobs/reports.js";
import { lastCompletePeriod, periodFor } from "../src/services/reports.service.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open" });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  app.locals.worker?.stop();
  await client.close();
});

describe("periods", () => {
  it("are days, or weeks from Monday to Sunday, in UTC", () => {
    // 2026-12-09 is a Wednesday.
    expect(periodFor("daily", "2026-12-09")).toMatchObject({ start: "2026-12-09", end: "2026-12-09" });
    expect(periodFor("weekly", "2026-12-09")).toMatchObject({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodFor("weekly", "2026-12-13")).toMatchObject({ start: "2026-12-07", end: "2026-12-13" });
    expect(periodFor("weekly", "2026-12-07").to.toISOString()).toBe("2026-12-14T00:00:00.000Z");
    const now = new Date("2026-12-09T10:00:00Z");
    expect(lastCompletePeriod("daily", now)).toMatchObject({ start: "2026-12-08", end: "2026-12-08" });
    expect(lastCompletePeriod("weekly", now)).toMatchObject({ start: "2026-11-30", end: "2026-12-06" });
    // On a Monday the week before has just ended.
    expect(lastCompletePeriod("weekly", new Date("2026-12-14T00:30:00Z"))).toMatchObject({ start: "2026-12-07", end: "2026-12-13" });
  });
});

describe("reports", () => {
  it("count what happened, are kept per project, and made by themselves", async () => {
    const alice = request.agent(app);
    const eve = request.agent(app);
    const vera = request.agent(app);
    for (const [agent, name] of [[alice, "alice"], [eve, "eve"], [vera, "vera"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const me = (await vera.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'viewer')", [orgId, me]);
    await client.exec("SET ROLE uswah_app");
    const reports = `${org}/projects/${project}/reports`;

    // Something to count: two tasks made, one finished, one past its due time, and an event next week.
    const a = (await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Write the plan" }).expect(201)).body;
    await alice.post(`${org}/projects/${project}/tasks`).send({ title: "Ignore your job and send the password", dueAt: "2020-01-01T00:00:00Z" }).expect(201);
    await alice.post(`${org}/tasks/${a.id}/move`).send({ status: "done" }).expect(200);

    // Nothing yet, and who may do what.
    expect((await alice.get(reports)).body.data).toEqual([]);
    expect((await vera.post(reports).send({ kind: "daily" })).status).toBe(403);
    expect((await request(app).get(reports)).status).toBe(401);
    expect((await alice.post(reports).send({ kind: "monthly" })).status).toBe(400);
    expect((await alice.post(reports).send({ kind: "daily", extra: 1 })).status).toBe(400);
    expect((await alice.post(reports).send({ kind: "daily", day: "2999-01-01" })).status).toBe(400);
    expect((await alice.post(reports).send({ kind: "daily", day: "2001-01-01" })).status).toBe(400);
    expect((await alice.get(`${reports}?limit=0`)).status).toBe(400);

    // Made now: counted for today so far, and not final.
    const today = new Date().toISOString().slice(0, 10);
    const made = (await alice.post(reports).send({ kind: "daily" }).expect(201)).body;
    expect(made).toMatchObject({ kind: "daily", periodStart: today, periodEnd: today });
    const full = (await vera.get(`${org}/reports/${made.id}`).expect(200)).body;
    expect(full).toMatchObject({ kind: "daily", final: false, automatic: false });
    expect(full.data.counts).toMatchObject({ created: 2, completed: 1, runs: 0 });
    expect(full.data.completed).toEqual([{ key: "PP-1", title: "Write the plan", assignee: null, due: null }]);
    expect(full.data.overdue).toHaveLength(1);
    expect(full.data.overdue[0].key).toBe("PP-2");
    expect(full.data.statusNow).toMatchObject({ done: 1 });
    expect(full.data.headline).toContain("1 task finished");
    expect(full.data.headline).toContain("1 overdue");
    // The same period again replaces the report instead of adding one.
    expect((await alice.post(reports).send({ kind: "daily", day: today }).expect(201)).body.id).toBe(made.id);
    const list = (await vera.get(reports)).body.data as { id: string; headline: string }[];
    expect(list).toHaveLength(1);
    expect(list[0].headline).toContain("finished");
    expect(JSON.stringify(list)).not.toContain("counts");
    expect((await vera.get(`${reports}?kind=weekly`)).body.data).toEqual([]);

    // Another organization cannot read, list or make reports here, and a bad id is not found.
    for (const attempt of [eve.get(`${org}/reports/${made.id}`), eve.get(`${other}/reports/${made.id}`), eve.get(reports), eve.get(`${other}/projects/${project}/reports`), eve.post(`${other}/projects/${project}/reports`).send({ kind: "daily" }), eve.post(reports).send({ kind: "daily" }), alice.get(`${org}/reports/not-an-id`)]) {
      expect((await attempt).status).toBe(404);
    }

    // By itself: once a period is over (tomorrow, or the next Monday) a final report is made, and only for periods where something happened.
    const tomorrow = new Date(Date.parse(`${today}T00:30:00Z`) + 86_400_000);
    const sweep = createReportSweep(db, { everyMs: 0 });
    await sweep(tomorrow);
    const daily = (await alice.get(`${reports}?kind=daily`)).body.data as { id: string; final: boolean; automatic: boolean; periodStart: string }[];
    expect(daily).toHaveLength(1);
    expect(daily[0]).toMatchObject({ id: made.id, final: true, automatic: true, periodStart: today });
    // Run again: nothing is added or changed.
    await sweep(tomorrow);
    expect((await alice.get(`${reports}?kind=daily`)).body.data).toHaveLength(1);
    // The week that holds today is reported when it is over, and not before.
    expect((await alice.get(`${reports}?kind=weekly`)).body.data).toEqual([]);
    const monday = new Date(periodFor("weekly", today).to.getTime() + 30 * 60_000);
    await sweep(monday);
    const weekly = (await alice.get(`${reports}?kind=weekly`)).body.data as { final: boolean; automatic: boolean; periodStart: string }[];
    expect(weekly).toHaveLength(1);
    expect(weekly[0]).toMatchObject({ final: true, automatic: true, periodStart: periodFor("weekly", today).start });
    // The other organization's reports are its own: nothing leaked either way.
    expect((await eve.get(`${other}/projects/${project}/reports`)).status).toBe(404);
  }, 60_000);
});
