// The migrations that move each tool into the hub also copy what was already connected. This starts from the
// database as it was before them, adds connections the old way, and applies the rest.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const migrations = fileURLToPath(new URL("../migrations", import.meta.url));
const client = new PGlite({ extensions: { citext } });
const db = drizzle(client);
const before = mkdtempSync(join(tmpdir(), "uswah-migrations-"));

const org = "00000000-0000-4000-8000-00000000000a";
const project = "00000000-0000-4000-8000-0000000000a1";
const reader = "00000000-0000-4000-8000-0000000000e1";
const writer = "00000000-0000-4000-8000-0000000000e2";

const rows = async (query: string) => (await client.query(query)).rows;

beforeAll(async () => {
  // Everything up to the migration that created the hub tables.
  cpSync(migrations, before, { recursive: true });
  const journal = JSON.parse(readFileSync(join(before, "meta/_journal.json"), "utf8")) as { entries: { idx: number }[] };
  writeFileSync(join(before, "meta/_journal.json"), JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx <= 68) }));
  await migrate(db, { migrationsFolder: before });

  await client.exec(`
    INSERT INTO organizations (id, name, slug) VALUES ('${org}', 'A', 'a');
    INSERT INTO projects (id, organization_id, name, key) VALUES ('${project}', '${org}', 'Alpha', 'ALP');
    INSERT INTO ai_employees (id, organization_id, project_id, name, title) VALUES
      ('${reader}', '${org}', '${project}', 'Reader', 'Reader'),
      ('${writer}', '${org}', '${project}', 'Writer', 'Writer');

    INSERT INTO slack_connections (project_id, organization_id, team_id, team_name, bot_user_id, token_encrypted, status)
      VALUES ('${project}', '${org}', 'T1', 'Acme', 'U1', 'sealed-slack', 'revoked');
    INSERT INTO slack_channels (project_id, organization_id, channel_id, name, private) VALUES ('${project}', '${org}', 'C1', 'general', false);
    INSERT INTO slack_access (employee_id, organization_id, project_id, level) VALUES
      ('${reader}', '${org}', '${project}', 'read'), ('${writer}', '${org}', '${project}', 'post');

    INSERT INTO linear_connections (project_id, organization_id, workspace_id, workspace_name, url_key, user_name, key_encrypted)
      VALUES ('${project}', '${org}', 'W1', 'Acme', 'acme', 'Sam', 'sealed-linear');
    INSERT INTO linear_teams (project_id, organization_id, team_id, key, name) VALUES ('${project}', '${org}', 'team-1', 'ENG', 'Engineering');
    INSERT INTO linear_access (employee_id, organization_id, project_id, level) VALUES ('${writer}', '${org}', '${project}', 'write');

    INSERT INTO notion_connections (project_id, organization_id, workspace_name, bot_name, token_encrypted)
      VALUES ('${project}', '${org}', 'Acme', 'Uswah', 'sealed-notion');
    INSERT INTO notion_items (project_id, organization_id, item_id, kind, title) VALUES ('${project}', '${org}', 'page-1', 'page', 'Handbook');
    INSERT INTO notion_access (employee_id, organization_id, project_id, level) VALUES ('${reader}', '${org}', '${project}', 'read');

    INSERT INTO github_connections (project_id, organization_id, repo, accounts)
      VALUES ('${project}', '${org}', 'acme/web', '[{"installationId":7,"login":"acme","avatarUrl":"","repositoryIds":[1]}]');
    INSERT INTO github_repositories (project_id, organization_id, repository_id, installation_id, full_name, private, default_branch, branch)
      VALUES ('${project}', '${org}', 1, 7, 'acme/web', true, 'main', 'develop');
    INSERT INTO github_access (employee_id, organization_id, project_id, level, repo) VALUES
      ('${reader}', '${org}', '${project}', 'read', NULL), ('${writer}', '${org}', '${project}', 'code', 'acme/web');
  `);

  // A server's migrations run as the owner of the tables, which row-level security also applies to.
  await client.exec(`
    CREATE ROLE owner_role NOSUPERUSER NOBYPASSRLS;
    DO $$ DECLARE t record; BEGIN
      FOR t IN SELECT schemaname, tablename FROM pg_tables WHERE schemaname IN ('public', 'drizzle') LOOP
        EXECUTE format('ALTER TABLE %I.%I OWNER TO owner_role', t.schemaname, t.tablename);
      END LOOP;
    END $$;
    ALTER SCHEMA drizzle OWNER TO owner_role;
    GRANT CREATE, USAGE ON SCHEMA public TO owner_role;
    GRANT CREATE ON DATABASE postgres TO owner_role;
    GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA drizzle TO owner_role;
    SET ROLE owner_role;
  `);
  await migrate(db, { migrationsFolder: migrations });
  await client.exec("RESET ROLE");
}, 60_000);

afterAll(async () => {
  await client.close();
  rmSync(before, { recursive: true, force: true });
});

const connection = (provider: string) => rows(`SELECT account_label, credential_encrypted, status, config FROM integrations WHERE provider = '${provider}'`);
const grants = (provider: string) =>
  rows(`SELECT e.name, g.level, g.scope FROM integration_grants g JOIN ai_employees e ON e.id = g.employee_id WHERE g.provider = '${provider}' ORDER BY e.name`);

describe("moving connections into the hub", () => {
  it("keeps Slack's token, channels and who may use it", async () => {
    expect(await connection("slack")).toEqual([{
      account_label: "Acme", credential_encrypted: "sealed-slack", status: "needs_reconnect",
      config: { teamId: "T1", botUserId: "U1", channels: [{ id: "C1", name: "general", private: false }] },
    }]);
    expect(await grants("slack")).toEqual([{ name: "Reader", level: "read", scope: {} }, { name: "Writer", level: "write", scope: {} }]);
  });

  it("keeps Linear's key, teams and who may use it", async () => {
    expect(await connection("linear")).toEqual([{
      account_label: "Acme", credential_encrypted: "sealed-linear", status: "connected",
      config: { workspaceId: "W1", urlKey: "acme", userName: "Sam", teams: [{ id: "team-1", key: "ENG", name: "Engineering" }] },
    }]);
    expect(await grants("linear")).toEqual([{ name: "Writer", level: "write", scope: {} }]);
  });

  it("keeps Notion's token, pages and who may use them", async () => {
    expect(await connection("notion")).toEqual([{
      account_label: "Acme", credential_encrypted: "sealed-notion", status: "connected",
      config: { botName: "Uswah", items: [{ id: "page-1", kind: "page", title: "Handbook" }] },
    }]);
    expect(await grants("notion")).toEqual([{ name: "Reader", level: "read", scope: {} }]);
  });

  it("keeps GitHub's repositories and branches, and who may read, write or change code", async () => {
    expect(await connection("github")).toEqual([{
      account_label: "acme", credential_encrypted: "", status: "connected",
      config: {
        repo: "acme/web",
        accounts: [{ installationId: 7, login: "acme", avatarUrl: "", repositoryIds: [1] }],
        repositories: [{ repositoryId: 1, installationId: 7, fullName: "acme/web", private: true, description: null, defaultBranch: "main", branch: "develop" }],
      },
    }]);
    expect(await grants("github")).toEqual([
      { name: "Reader", level: "read", scope: {} },
      { name: "Writer", level: "write", scope: { code: true, repo: "acme/web" } },
    ]);
  });

  it("then removes the old tables, so no second copy of a token is left", async () => {
    expect(await rows("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename ~ '^(github|slack|linear|notion|gmail|google)_(connections|access|channels|teams|items|repositories)$'")).toEqual([]);
  });

  it("forces row-level security again on every table it copied between", async () => {
    expect(await rows("SELECT relname FROM pg_class WHERE relrowsecurity AND NOT relforcerowsecurity")).toEqual([]);
  });
});
