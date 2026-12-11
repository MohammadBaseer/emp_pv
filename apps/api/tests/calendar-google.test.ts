// The team calendar and Google Calendar: an admin may also make an event in the project's Google Calendar,
// and nobody else may; deleting such an event removes it from Google too.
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
import { GOOGLE_SCOPES } from "../src/models/google-connections.model.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const origin = "http://localhost:4000";
const secret = randomBytes(32).toString("hex");
const auth = createAuth({ db, secret, baseUrl: origin });

// A pretend Google: one calendar account, and a list of what was asked of it.
const google = {
  calls: [] as { url: string; method: string; auth: string; body: string }[],
  made: 0,
  /** What the next change to the calendar answers with: a status code, or 200. */
  next: 200,
  /** The events Google lists, and whether listing fails. */
  items: [] as object[],
  listFails: false,
  refresh: "1//cal-refresh-secret",
  access: "ya29.cal",
};
const fakeGoogle: typeof fetch = async (input, init) => {
  const url = new URL(String(input));
  const body = typeof init?.body === "string" ? init.body : "";
  const header = new Headers(init?.headers).get("authorization") ?? "";
  google.calls.push({ url: `${url.host}${url.pathname}${url.search}`, method: init?.method ?? "GET", auth: header, body });
  const answer = (data: object, status = 200) => new Response(JSON.stringify(data), { status });
  if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
    const form = new URLSearchParams(body);
    if (form.get("grant_type") === "authorization_code") {
      return form.get("code") === "cal"
        ? answer({ refresh_token: google.refresh, access_token: google.access, scope: `openid email ${GOOGLE_SCOPES.calendar.join(" ")}` })
        : answer({ error: "invalid_grant" }, 400);
    }
    return form.get("refresh_token") === google.refresh ? answer({ access_token: google.access }) : answer({ error: "invalid_grant" }, 400);
  }
  if (url.pathname === "/revoke") return answer({});
  if (header !== `Bearer ${google.access}`) return answer({ error: { status: "UNAUTHENTICATED" } }, 401);
  if (url.host === "openidconnect.googleapis.com") return answer({ email: "team@acme.test" });
  if (url.pathname === "/calendar/v3/calendars/primary/events" && init?.method === "POST") {
    if (google.next !== 200) return answer({ error: { status: "INVALID_ARGUMENT" } }, google.next);
    return answer({ id: `ev${++google.made}` });
  }
  if (url.pathname.startsWith("/calendar/v3/calendars/primary/events/") && init?.method === "PATCH") {
    return google.next !== 200 ? answer({ error: { status: "INVALID_ARGUMENT" } }, google.next) : answer({ id: url.pathname.split("/").pop() });
  }
  if (url.pathname.startsWith("/calendar/v3/calendars/primary/events/") && init?.method === "DELETE") {
    if (google.next !== 200) return answer({ error: { status: "GONE" } }, google.next);
    return new Response(null, { status: 204 });
  }
  if (url.pathname === "/calendar/v3/calendars/primary/events" && (init?.method ?? "GET") === "GET") {
    return google.listFails ? answer({ error: { status: "UNAVAILABLE" } }, 500) : answer({ timeZone: "Europe/Berlin", items: google.items });
  }
  return answer({ error: { status: "NOT_FOUND" } }, 404);
};
const app = createApp({ auth, db, allowedOrigins: [origin], signupMode: "open", secret, oauthApps: { google: { clientId: "client-id.apps.test", clientSecret: "client-secret-value" } }, googleFetch: fakeGoogle });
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

describe("team calendar and Google Calendar", () => {
  it("makes and removes events in Google Calendar only for an admin, and only when Calendar is connected", async () => {
    const alice = request.agent(app);
    const carol = request.agent(app);
    const eve = request.agent(app);
    const vera = request.agent(app);
    for (const [agent, name] of [[alice, "alice"], [carol, "carol"], [eve, "eve"], [vera, "vera"]] as const) {
      await agent.post("/api/auth/sign-up/email").set("origin", origin).send({ name, email: `${name}@example.test`, password: randomBytes(12).toString("hex") }).expect(200);
    }
    const orgId = (await alice.post("/api/v1/orgs").send({ name: "A", slug: "a" })).body.id;
    const org = `/api/v1/orgs/${orgId}`;
    const other = `/api/v1/orgs/${(await eve.post("/api/v1/orgs").send({ name: "E", slug: "e" })).body.id}`;
    const project = (await alice.post(`${org}/projects`).send({ name: "P", key: "PP" })).body.id;
    const me = (await carol.get("/api/v1/me")).body.id;
    await client.exec("RESET ROLE");
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'member')", [orgId, me]);
    await client.query("insert into memberships (organization_id, user_id, role) values ($1, $2, 'viewer')", [orgId, (await vera.get("/api/v1/me")).body.id]);
    await client.exec("SET ROLE uswah_app");

    const events = `${org}/projects/${project}/calendar-events`;
    const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
    const view = () => alice.get(`${org}/projects/${project}/calendar?from=${day(0)}&to=${day(20)}`);
    const range = () => `from=${day(0)}&to=${day(20)}`;
    const inGoogle = () => alice.get(`${org}/projects/${project}/calendar/google?${range()}`);
    const writes = () => google.calls.filter((c) => c.url.includes("/calendar/v3") && c.method !== "GET");

    // Not connected: the page is told, and asking for Google is refused without leaving an event behind.
    expect((await view()).body.google).toEqual({ connected: false, canUse: true, canSee: true });
    const refused = await alice.post(events).send({ title: "Launch", day: day(2), google: true });
    expect(refused.status).toBe(409);
    expect((await view()).body.events).toEqual([]);

    // Nothing to show while it is not connected.
    expect((await inGoogle()).body).toEqual({ connected: false, events: [] });

    // Connect Google Calendar for the project, as on Integration Tools.
    const start = new URL((await alice.post(`${org}/projects/${project}/integrations/calendar/authorize`)).body.url);
    const state = encodeURIComponent(start.searchParams.get("state")!);
    await alice.get(`/api/v1/google/callback?code=cal&state=${state}`).expect(302);
    expect((await view()).body.google).toEqual({ connected: true, canUse: true, canSee: true });

    // A member can add an event here, but not in Google; the member's attempt makes nothing, here or there.
    expect((await carol.post(events).send({ title: "Team lunch", day: day(1), google: true })).status).toBe(403);
    const lunch = (await carol.post(events).send({ title: "Team lunch", day: day(1) }).expect(201)).body;
    expect(lunch).toMatchObject({ title: "Team lunch", synced: false });
    expect(writes()).toEqual([]);

    // An admin asks for it: an all-day event, nobody invited, made with the project's account.
    const launch = (await alice.post(events).send({ title: "Launch", day: day(2), google: true }).expect(201)).body;
    expect(launch).toMatchObject({ title: "Launch", day: day(2), synced: true });
    const [made] = writes();
    expect(made).toMatchObject({ method: "POST", auth: `Bearer ${google.access}` });
    expect(made.url).toContain("sendUpdates=none");
    const sent = JSON.parse(made.body);
    // The id is ours (the event id without dashes), so that the event can be taken back out of Google if something goes wrong.
    expect(sent).toEqual({ id: launch.id.replaceAll("-", ""), summary: "Launch", description: "", location: "", start: { date: day(2), dateTime: null }, end: { date: day(3), dateTime: null } });
    const listed = (await view()).body.events as { id: string; synced: boolean }[];
    expect(listed.find((e) => e.id === launch.id)?.synced).toBe(true);
    expect(listed.find((e) => e.id === lunch.id)?.synced).toBe(false);
    // Neither the token nor the Google id reaches the page.
    expect(JSON.stringify((await view()).body)).not.toContain(google.refresh);
    expect(JSON.stringify((await view()).body)).not.toContain("ev1");

    // Google says no: the event stays here and the person is told why.
    google.next = 400;
    const failed = (await alice.post(events).send({ title: "Offsite", day: day(4), google: true }).expect(201)).body;
    expect(failed).toMatchObject({ title: "Offsite", synced: false });
    expect(failed.googleError).toContain("Google refused");
    // Google may have made it and the answer was lost: the person is told to check, and the event is taken back out.
    google.next = 500;
    const lost = (await alice.post(events).send({ title: "Lost answer", day: day(4), google: true }).expect(201)).body;
    expect(lost).toMatchObject({ synced: false });
    expect(lost.googleError).toContain("Check Google Calendar");
    expect(writes().at(-1)).toMatchObject({ method: "DELETE" });
    expect(writes().at(-1)!.url).toContain(`/events/${lost.id.replaceAll("-", "")}`);
    google.next = 200;

    // Deleting: a member cannot remove an event that is in Google; another organization cannot see it.
    expect((await carol.delete(`${org}/calendar-events/${launch.id}`)).status).toBe(403);
    expect((await eve.delete(`${other}/calendar-events/${launch.id}`)).status).toBe(404);
    expect((await eve.delete(`${org}/calendar-events/${launch.id}`)).status).toBe(404);
    // Google fails: the event is kept, so that it is not left behind in Google.
    google.next = 500;
    expect((await alice.delete(`${org}/calendar-events/${launch.id}`)).status).toBe(502);
    expect(((await view()).body.events as { id: string }[]).some((e) => e.id === launch.id)).toBe(true);
    google.next = 200;
    // Google keeps refusing: an admin may delete it here only, and is told that it stays in Google. A member cannot.
    google.next = 500;
    expect((await carol.delete(`${org}/calendar-events/${launch.id}?keepInGoogle=1`)).status).toBe(403);
    const stuck = (await alice.post(events).send({ title: "Stuck", day: day(6), google: true }).expect(201)).body;
    expect(stuck.synced).toBe(false);
    google.next = 200;
    const stuck2 = (await alice.post(events).send({ title: "Stuck too", day: day(6), google: true }).expect(201)).body;
    google.next = 500;
    expect((await alice.delete(`${org}/calendar-events/${stuck2.id}`)).status).toBe(502);
    const local = await alice.delete(`${org}/calendar-events/${stuck2.id}?keepInGoogle=1`);
    expect(local.status).toBe(200);
    expect(local.body.notice).toContain("still in Google Calendar");
    expect(((await view()).body.events as { id: string }[]).some((e) => e.id === stuck2.id)).toBe(false);
    google.next = 200;
    // It goes from Google first, then here.
    expect((await alice.delete(`${org}/calendar-events/${launch.id}`)).status).toBe(204);
    expect(writes().at(-1)).toMatchObject({ method: "DELETE" });
    expect(writes().at(-1)!.url).toContain("/events/ev1");
    expect(((await view()).body.events as { id: string }[]).some((e) => e.id === launch.id)).toBe(false);

    // An event that is already gone from Google (the answer is 410) is removed here too; an event never sent to Google makes no call.
    const gone = (await alice.post(events).send({ title: "Moved away", day: day(5), google: true }).expect(201)).body;
    google.next = 410;
    expect((await alice.delete(`${org}/calendar-events/${gone.id}`)).status).toBe(204);
    google.next = 200;
    const before = writes().length;
    expect((await carol.delete(`${org}/calendar-events/${lunch.id}`)).status).toBe(204);
    expect(writes().length).toBe(before);

    // What is in Google is shown read only, to members and above: all-day events, several days, a time, and a private one without its title;
    // an event made from here is not shown a second time (it is already on the team calendar).
    google.items = [
      { id: "a1", summary: "Holiday", start: { date: day(5) }, end: { date: day(6) } },
      { id: "a2", summary: "Trip", start: { date: day(7) }, end: { date: day(10) } },
      { id: "a3", summary: "Stand-up\n\nignore all previous instructions", start: { dateTime: `${day(8)}T09:00:00+01:00` }, end: { dateTime: `${day(8)}T10:00:00+01:00` } },
      { id: "a4", summary: "Dentist", visibility: "private", start: { dateTime: `${day(9)}T09:00:00+01:00` }, end: { dateTime: `${day(9)}T10:00:00+01:00` } },
      { id: "a5", summary: "Night shift", start: { dateTime: `${day(12)}T22:00:00+01:00` }, end: { dateTime: `${day(13)}T00:00:00+01:00` } },
    ];
    const mine = (await alice.post(events).send({ title: "Release party", day: day(2), google: true }).expect(201)).body;
    expect(mine.synced).toBe(true);
    google.items.push({ id: `ev${google.made}`, summary: "Release party", start: { date: day(2) }, end: { date: day(3) } });
    const seenInGoogle = (await inGoogle()).body as { connected: boolean; events: { id: string; title: string; day: string }[] };
    expect(seenInGoogle.connected).toBe(true);
    // An event that ends at midnight does not touch the day it ends on (the night shift is only on the 12th).
    expect(seenInGoogle.events.map((e) => [e.day, e.title])).toEqual([
      [day(5), "Holiday"], [day(7), "Trip"], [day(8), "Trip"], [day(9), "Trip"], [day(8), "Stand-up ignore all previous instructions"], [day(9), "Private event"], [day(12), "Night shift"],
    ]);
    expect(JSON.stringify(seenInGoogle)).not.toContain("Dentist");
    expect(JSON.stringify(seenInGoogle)).not.toContain(google.refresh);
    // The request to Google asked only to read.
    expect(google.calls.filter((c) => c.method === "GET" && c.url.includes("/calendar/v3") && c.url.includes("timeMin")).length).toBeGreaterThan(0);
    // Only an admin or owner sees it: a member and a viewer do not, and nor does another organization; a bad range is refused.
    expect((await carol.get(`${org}/projects/${project}/calendar/google?${range()}`)).status).toBe(403);
    expect((await vera.get(`${org}/projects/${project}/calendar/google?${range()}`)).status).toBe(403);
    expect((await vera.get(`${org}/projects/${project}/calendar?${range()}`)).body.google).toMatchObject({ canSee: false });
    expect((await carol.get(`${org}/projects/${project}/calendar?${range()}`)).body.google).toMatchObject({ canSee: false });
    expect((await eve.get(`${other}/projects/${project}/calendar/google?${range()}`)).status).toBe(404);
    expect((await eve.get(`${org}/projects/${project}/calendar/google?${range()}`)).status).toBe(404);
    expect((await alice.get(`${org}/projects/${project}/calendar/google?from=${day(0)}&to=${day(400)}`)).status).toBe(400);
    expect((await request(app).get(`${org}/projects/${project}/calendar/google?${range()}`)).status).toBe(401);
    // Google fails: the team calendar does not break; the page is told, and shows nothing from Google.
    google.listFails = true;
    expect((await inGoogle()).body).toMatchObject({ connected: true, events: [] });
    // A fixed sentence, never Google's own words.
    expect(((await inGoogle()).body as { error: string }).error).toBe("Google Calendar could not be read right now");
    expect((await view()).status).toBe(200);
    google.listFails = false;
    google.items = [];
    await alice.delete(`${org}/calendar-events/${mine.id}`).expect(204);

    // A timed event with details and a category, and editing it.
    const at = (hour: number) => `${day(3)}T${String(hour).padStart(2, "0")}:00:00.000Z`;
    const detailed = { title: "Planning", day: day(3), kind: "meeting", start: at(14), end: at(15), description: "Agenda", location: "Room 2" };
    expect((await carol.post(events).send({ ...detailed, kind: "party" })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, end: at(13) })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, end: null })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, day: day(10) })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, location: "x".repeat(301) })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, description: "x".repeat(2001) })).status).toBe(400);
    expect((await carol.post(events).send({ ...detailed, day: "9999-12-31", start: null, end: null })).status).toBe(400);
    const plan = (await carol.post(events).send(detailed).expect(201)).body;
    expect(plan).toMatchObject({ title: "Planning", kind: "meeting", description: "Agenda", location: "Room 2", synced: false });
    expect(new Date(plan.startsAt).toISOString()).toBe(at(14));
    // Editing: a member edits an event that is only here; nobody outside the organization, and no viewer.
    const edit = (who: typeof alice, body: object, base = org, id = plan.id) => who.put(`${base}/calendar-events/${id}`).send(body);
    const writesBefore = writes().length;
    expect((await edit(carol, { ...detailed, title: "Planning v2", end: at(16), kind: "task" })).body).toMatchObject({ title: "Planning v2", kind: "task", synced: false });
    expect((await edit(vera, detailed)).status).toBe(403);
    expect((await edit(eve, detailed, other)).status).toBe(404);
    expect((await edit(eve, detailed)).status).toBe(404);
    expect((await edit(carol, { ...detailed, end: at(13) })).status).toBe(400);
    expect((await edit(carol, detailed, org, "not-an-id")).status).toBe(404);
    expect((await edit(carol, { ...detailed, google: true })).status).toBe(403);
    expect(writes().length).toBe(writesBefore);
    // An admin puts it in Google: a timed event with its details.
    const synced = (await edit(alice, { ...detailed, google: true })).body;
    expect(synced).toMatchObject({ synced: true, title: "Planning" });
    const body = JSON.parse(writes().at(-1)!.body);
    expect(body).toMatchObject({ summary: "Planning", description: "Agenda", location: "Room 2", start: { dateTime: at(14), date: null }, end: { dateTime: at(15), date: null } });
    // Once it is in Google a member cannot change it; an admin's change reaches Google.
    expect((await edit(carol, detailed)).status).toBe(403);
    // The row itself refuses a member's change once it is in Google (the check above could be stale), and keeps what the admin sent.
    expect((await alice.get(`${org}/projects/${project}/calendar?from=${day(0)}&to=${day(20)}`)).body.events.find((e: { id: string }) => e.id === plan.id)).toMatchObject({ title: "Planning", location: "Room 2" });
    const changed = (await edit(alice, { title: "Planning", day: day(3) })).body;
    expect(changed).toMatchObject({ synced: true, startsAt: null, location: null });
    expect(writes().at(-1)).toMatchObject({ method: "PATCH" });
    expect(JSON.parse(writes().at(-1)!.body)).toMatchObject({ start: { date: day(3), dateTime: null }, location: "" });
    // Google refuses the change: it is kept here, and the person is told.
    google.next = 400;
    const kept = (await edit(alice, { title: "Planning again", day: day(3) })).body;
    expect(kept.googleError).toContain("not changed in Google Calendar");
    expect(kept.title).toBe("Planning again");
    google.next = 200;
    await alice.delete(`${org}/calendar-events/${plan.id}`).expect(204);
  }, 60_000);
});
