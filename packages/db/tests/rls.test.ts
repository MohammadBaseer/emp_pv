// Runs the real migrations on PGlite (in-process Postgres), so no server is needed.
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { invitations, organizations, projects, withInviteToken, withOrg, withPlatformAdmin } from "../src/index.js";

const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const orgA = "00000000-0000-4000-8000-00000000000a";
const orgB = "00000000-0000-4000-8000-00000000000b";

beforeAll(async () => {
  await migrate(db, { migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)) });
  await db.insert(organizations).values([
    { id: orgA, name: "A", slug: "a" },
    { id: orgB, name: "B", slug: "b" },
  ]);
  await db.insert(projects).values([
    { organizationId: orgA, name: "Alpha", key: "ALP" },
    { organizationId: orgB, name: "Beta", key: "BET" },
  ]);
  // The default PGlite user is a superuser, which bypasses RLS; switch to a plain role.
  await client.exec(`
    CREATE ROLE app_user NOSUPERUSER NOBYPASSRLS;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
    SET ROLE app_user;
  `);
});

afterAll(async () => {
  await client.close();
});

describe("row-level security", () => {
  it("shows an organisation only its own rows", async () => {
    const rows = await withOrg(db, orgA, (tx) => tx.select().from(projects));
    expect(rows.map((p) => p.name)).toEqual(["Alpha"]);
    const orgs = await withOrg(db, orgA, (tx) => tx.select().from(organizations));
    expect(orgs.map((o) => o.id)).toEqual([orgA]);
  });

  it("shows nothing when no organisation is set", async () => {
    expect(await db.select().from(projects)).toEqual([]);
  });

  it("rejects writing a row into another organisation", async () => {
    await expect(
      withOrg(db, orgA, (tx) => tx.insert(projects).values({ organizationId: orgB, name: "Intruder", key: "INT" })),
    ).rejects.toMatchObject({ cause: { message: expect.stringContaining("row-level security") } });
  });

  it("cannot update or delete another organisation's rows", async () => {
    await withOrg(db, orgA, async (tx) => {
      await tx.update(projects).set({ name: "Changed" }).where(sql`${projects.organizationId} = ${orgB}`);
      await tx.delete(projects).where(sql`${projects.organizationId} = ${orgB}`);
    });
    const rows = await withOrg(db, orgB, (tx) => tx.select().from(projects));
    expect(rows.map((p) => p.name)).toEqual(["Beta"]);
  });
});

describe("invitation and platform-admin policies", () => {
  const tokenHash = "a".repeat(64);
  const invitationId = "00000000-0000-4000-8000-0000000000c1";

  beforeAll(async () => {
    await withOrg(db, orgA, (tx) =>
      tx.insert(invitations).values({ id: invitationId, organizationId: orgA, email: "new@example.test", tokenHash, expiresAt: new Date(Date.now() + 86_400_000) }),
    );
  });

  it("hides invitations from other organisations and from callers without context", async () => {
    expect(await withOrg(db, orgB, (tx) => tx.select().from(invitations))).toEqual([]);
    expect(await db.select().from(invitations)).toEqual([]);
  });

  it("lets a link holder read only their invitation and its organisation", async () => {
    const rows = await withInviteToken(db, tokenHash, (tx) => tx.select().from(invitations));
    expect(rows.map((r) => r.id)).toEqual([invitationId]);
    const orgs = await withInviteToken(db, tokenHash, (tx) => tx.select().from(organizations));
    expect(orgs.map((o) => o.id)).toEqual([orgA]);
    expect(await withInviteToken(db, "b".repeat(64), (tx) => tx.select().from(invitations))).toEqual([]);
  });

  it("does not let a link holder change the invitation", async () => {
    await withInviteToken(db, tokenHash, (tx) => tx.update(invitations).set({ role: "owner" }));
    const [row] = await withOrg(db, orgA, (tx) => tx.select().from(invitations));
    expect(row!.role).toBe("member");
  });

  it("lets a platform admin read every organisation but not write", async () => {
    const orgs = await withPlatformAdmin(db, (tx) => tx.select().from(organizations));
    expect(orgs.map((o) => o.id).sort()).toEqual([orgA, orgB]);
    await expect(
      withPlatformAdmin(db, (tx) => tx.insert(projects).values({ organizationId: orgA, name: "Sneaky", key: "SNK" })),
    ).rejects.toMatchObject({ cause: { message: expect.stringContaining("row-level security") } });
  });
});
