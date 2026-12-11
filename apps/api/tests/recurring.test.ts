// Recurring tasks: the next time a schedule fires (time zones, daylight saving), the routes, and the sweep that makes tasks.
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
import type { Llm } from "../src/config/llm.js";
import { createRecurringSweep } from "../src/jobs/recurring-tasks.js";
import { nextRun } from "../src/services/recurring.service.js";
import { createRunStarter } from "../src/services/runs.service.js";
import { createToolRegistry } from "../src/tools/registry.js";
import { subtasksTool } from "../src/tools/subtasks.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const auth = createAuth({ db, secret: randomBytes(32).toString("hex"), baseUrl: origin });
const llm: Llm = { model: "fake", generate: async () => ({ text: "ok", inputTokens: 1, outputTokens: 1 }) };
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", llm, dailyRunLimit: 50 });
const path = (relative: string) => fileURLToPath(new URL(`../../../packages/db/${relative}`, import.meta.url));
const password = () => randomBytes(12).toString("hex");

beforeAll(async () => {
  await migrate(db, { migrationsFolder: path("migrations") });
  await client.exec(readFileSync(path("sql/app-role.sql"), "utf8"));
  await client.exec("SET ROLE uswah_app");
});
afterAll(async () => {
  await client.close();
});

const daily = { frequency: "daily", hour: 9, minute: 0, weekday: null, dayOfMonth: null, timezone: "UTC" };

describe("next run", () => {
  it("finds the next time of a daily rule", () => {
    expect(nextRun(daily, new Date("2026-03-10T08:00:00Z")).toISOString()).toBe("2026-03-10T09:00:00.000Z");
    expect(nextRun(daily, new Date("2026-03-10T09:00:00Z")).toISOString()).toBe("2026-03-11T09:00:00.000Z");
  });

  it("uses the local time of the zone, also across the daylight saving change", () => {
    const berlin = { ...daily, timezone: "Europe/Berlin" };
    // 9:00 in Berlin is 08:00 UTC in winter and 07:00 UTC in summer; the clocks change on 29 March 2026.
    expect(nextRun(berlin, new Date("2026-03-27T12:00:00Z")).toISOString()).toBe("2026-03-28T08:00:00.000Z");
    expect(nextRun(berlin, new Date("2026-03-28T12:00:00Z")).toISOString()).toBe("2026-03-29T07:00:00.000Z");
    // A zone ahead of UTC, early local day: still the right local day.
    expect(nextRun({ ...daily, timezone: "Asia/Kabul", hour: 1 }, new Date("2026-03-10T20:00:00Z")).toISOString()).toBe("2026-03-10T20:30:00.000Z");
  });

  it("finds the weekday (0 is Monday) and the day of the month", () => {
    // 10 March 2026 is a Tuesday.
    expect(nextRun({ ...daily, frequency: "weekly", weekday: 0 }, new Date("2026-03-10T10:00:00Z")).toISOString()).toBe("2026-03-16T09:00:00.000Z");
    expect(nextRun({ ...daily, frequency: "weekly", weekday: 1 }, new Date("2026-03-10T10:00:00Z")).toISOString()).toBe("2026-03-17T09:00:00.000Z");
    expect(nextRun({ ...daily, frequency: "monthly", dayOfMonth: 28 }, new Date("2026-03-10T10:00:00Z")).toISOString()).toBe("2026-03-28T09:00:00.000Z");
    expect(nextRun({ ...daily, frequency: "monthly", dayOfMonth: 5 }, new Date("2026-12-10T10:00:00Z")).toISOString()).toBe("2027-01-05T09:00:00.000Z");
  });
});

describe("recurring tasks", () => {
  it("makes rules, validates them, keeps organizations apart, and makes tasks when due", async () => {
    const alice = request.agent(app);
    await alice.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "alice", email: "alice@example.test", password: password() }).expect(200);
    const org = `/api/v1/orgs/${(await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id}`;
    const orgId = org.split("/").pop()!;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const jd = (await alice.post(`${org}/projects/${project}/job-descriptions`).send({ title: "Writer", contentMd: "# Writer" })).body;
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/submit`);
    await alice.post(`${org}/job-description-versions/${jd.latestVersion.id}/approve`);
    const employee = (await alice.post(`${org}/projects/${project}/employees`).send({ name: "Mira", title: "Writer", jobDescriptionId: jd.id })).body.id;
    await alice.post(`${org}/employees/${employee}/submit-for-approval`);
    await alice.post(`${org}/employees/${employee}/hire`);
    const rules = `${org}/projects/${project}/recurring-tasks`;

    // Validation.
    expect((await alice.post(rules).send({ title: "x", frequency: "weekly", hour: 9, minute: 0 })).status).toBe(400);
    expect((await alice.post(rules).send({ title: "x", frequency: "monthly", hour: 9, minute: 0, dayOfMonth: 31 })).status).toBe(400);
    expect((await alice.post(rules).send({ title: "x", frequency: "daily", hour: 25, minute: 0 })).status).toBe(400);
    expect((await alice.post(rules).send({ title: "x", frequency: "daily", hour: 9, minute: 0, timezone: "Mars/Base" })).status).toBe(400);
    expect((await alice.post(rules).send({ title: "x", frequency: "daily", hour: 9, minute: 0, autoRun: true })).status).toBe(400);
    expect((await alice.post(rules).send({ title: "x", frequency: "daily", hour: 9, minute: 0, assigneeEmployeeId: crypto.randomUUID() })).status).toBe(400);

    const plain = (await alice.post(rules).send({ title: "Weekly report", descriptionMd: "Summarize the week", frequency: "weekly", weekday: 0, hour: 9, minute: 0, assigneeEmployeeId: employee })).body;
    const auto = (await alice.post(rules).send({ title: "Daily digest", frequency: "daily", hour: 7, minute: 30, assigneeEmployeeId: employee, autoRun: true })).body;
    expect(plain.nextRunAt).toBeTruthy();
    expect((await alice.get(rules)).body.data).toHaveLength(2);

    // Another organization sees and changes nothing.
    const eve = request.agent(app);
    await eve.post("/api/auth/sign-up/email").set("origin", origin).send({ name: "eve", email: "eve@example.test", password: password() }).expect(200);
    await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" });
    expect((await eve.get(rules)).status).toBe(404);
    expect((await eve.post(rules).send({ title: "x", frequency: "daily", hour: 9, minute: 0 })).status).toBe(404);
    expect((await eve.patch(`${org}/recurring-tasks/${plain.id}`).send({ enabled: false })).status).toBe(404);
    expect((await eve.delete(`${org}/recurring-tasks/${plain.id}`)).status).toBe(404);

    // Nothing is due yet, so nothing is made.
    const tools = createToolRegistry([subtasksTool]);
    const sweep = createRecurringSweep(db, createRunStarter({ registry: tools, llm, dailyRunLimit: 50 }));
    await sweep(new Date());
    expect((await alice.get(`${org}/projects/${project}/tasks`)).body.data).toHaveLength(0);

    // Far in the future both are due: one task each, however many times were missed, and each moves to its next time.
    const later = new Date(Date.now() + 10 * 86_400_000);
    await sweep(later);
    await sweep(later);
    const made = (await alice.get(`${org}/projects/${project}/tasks`)).body.data as { title: string; status: string; labels: string[]; assigneeEmployeeId: string; descriptionMd: string }[];
    expect(made.map((t) => t.title).sort()).toEqual(["Daily digest", "Weekly report"]);
    const report = made.find((t) => t.title === "Weekly report")!;
    expect(report).toMatchObject({ status: "backlog", assigneeEmployeeId: employee, descriptionMd: "Summarize the week" });
    expect(report.labels).toContain("recurring");
    // The rule with "start work" began a run.
    expect(made.find((t) => t.title === "Daily digest")!.status).toBe("in_progress");
    const after = (await alice.get(rules)).body.data as { id: string; nextRunAt: string; lastRunAt: string }[];
    for (const r of after) {
      expect(new Date(r.nextRunAt).getTime()).toBeGreaterThan(later.getTime());
      expect(r.lastRunAt).toBeTruthy();
    }

    // A rule that is switched off makes nothing; switching it on again counts from now.
    expect((await alice.patch(`${org}/recurring-tasks/${plain.id}`).send({ enabled: false })).body.enabled).toBe(false);
    await sweep(new Date(later.getTime() + 30 * 86_400_000));
    expect((await alice.get(`${org}/projects/${project}/tasks`)).body.data.filter((t: { title: string }) => t.title === "Weekly report")).toHaveLength(1);
    const on = (await alice.patch(`${org}/recurring-tasks/${plain.id}`).send({ enabled: true, hour: 10 })).body;
    expect(new Date(on.nextRunAt).getTime()).toBeGreaterThan(Date.now());
    expect((await alice.patch(`${org}/recurring-tasks/${plain.id}`).send({})).status).toBe(400);
    expect((await alice.patch(`${org}/recurring-tasks/${plain.id}`).send({ frequency: "monthly" })).status).toBe(400);

    // A rule whose run cannot start (the employee is already busy) still makes its task, tells its maker, and moves on.
    await alice.patch(`${org}/recurring-tasks/${auto.id}`).send({ hour: 8 });
    const far = new Date(Date.now() + 60 * 86_400_000);
    await createRecurringSweep(db, createRunStarter({ registry: tools, llm, dailyRunLimit: 1 }))(far);
    const inbox = (await alice.get(`${org}/me/inbox`)).body.data as { kind: string }[];
    expect(inbox.some((i) => i.kind === "recurring_not_started")).toBe(true);

    expect((await alice.delete(`${org}/recurring-tasks/${plain.id}`)).status).toBe(204);
    expect((await alice.get(rules)).body.data).toHaveLength(1);
    void orgId;
  });
});
