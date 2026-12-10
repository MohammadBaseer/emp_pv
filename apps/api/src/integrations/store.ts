// How a tool reads and writes its connection and its employees' access in the hub tables.
import { schema } from "@uswah/db";
import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../tools/types.js";

const { integrations, integrationGrants: grants } = schema;
type Provider = (typeof schema.integrationProviders)[number];
type Level = "read" | "write";

/** `Config` is what this service keeps besides its credential. Keys may be missing on a row that was never set up. */
export function hubStore<Config extends object>(provider: Provider) {
  const own = (orgId: string, projectId: string) =>
    and(eq(integrations.projectId, projectId), eq(integrations.provider, provider), eq(integrations.organizationId, orgId));
  const theirs = (orgId: string, employeeId: string) =>
    and(eq(grants.employeeId, employeeId), eq(grants.provider, provider), eq(grants.organizationId, orgId));
  const read = (row: typeof integrations.$inferSelect) => ({ ...row, config: row.config as Partial<Config> });

  return {
    async connection(tx: Tx, orgId: string, projectId: string) {
      const [row] = await tx.select().from(integrations).where(own(orgId, projectId));
      return row && read(row);
    },
    /** Connects, or reconnects. Settings that are not given here (what admins chose) stay as they were. */
    async save(tx: Tx, orgId: string, projectId: string, { accountLabel, credential, config }: { accountLabel: string; credential: string; config: Partial<Config> }) {
      const values = { accountLabel, credentialEncrypted: credential, status: "connected" as const, checkedAt: new Date() };
      await tx.insert(integrations).values({ projectId, provider, organizationId: orgId, config: config as Record<string, unknown>, ...values })
        .onConflictDoUpdate({
          target: [integrations.projectId, integrations.provider],
          set: { ...values, config: sql`${integrations.config} || ${JSON.stringify(config)}::jsonb` },
        });
    },
    /** Changes some settings and, optionally, whether the connection works. */
    async update(tx: Tx, orgId: string, projectId: string, change: { config?: Partial<Config>; status?: "connected" | "needs_reconnect"; checkedAt?: Date }) {
      const { config, ...rest } = change;
      await tx.update(integrations)
        .set({ ...rest, ...(config ? { config: sql`${integrations.config} || ${JSON.stringify(config)}::jsonb` } : {}) })
        .where(own(orgId, projectId));
    },
    /** Forgets the connection; every employee's access goes with it. */
    async remove(tx: Tx, orgId: string, projectId: string) {
      await tx.delete(integrations).where(own(orgId, projectId));
    },
    /** Who in the project may use it. */
    access: (tx: Tx, orgId: string, projectId: string) =>
      tx.select({ employeeId: grants.employeeId, level: grants.level, scope: grants.scope }).from(grants)
        .where(and(eq(grants.projectId, projectId), eq(grants.provider, provider), eq(grants.organizationId, orgId))),
    /** One employee's access together with the connection it uses. */
    async employee(tx: Tx, orgId: string, employeeId: string) {
      const [row] = await tx.select({ grant: grants, connection: integrations }).from(grants)
        .innerJoin(integrations, and(eq(integrations.projectId, grants.projectId), eq(integrations.provider, grants.provider)))
        .where(theirs(orgId, employeeId));
      return row && { level: row.grant.level, scope: row.grant.scope, projectId: row.grant.projectId, connection: read(row.connection) };
    },
    async grant(tx: Tx, orgId: string, projectId: string, employeeId: string, level: Level, scope: Record<string, unknown> = {}) {
      await tx.insert(grants).values({ employeeId, provider, organizationId: orgId, projectId, level, scope })
        .onConflictDoUpdate({ target: [grants.employeeId, grants.provider], set: { level, scope } });
    },
    async revoke(tx: Tx, orgId: string, employeeId: string) {
      await tx.delete(grants).where(theirs(orgId, employeeId));
    },
  };
}
