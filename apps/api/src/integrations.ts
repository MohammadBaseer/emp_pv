// Integration Tools: what each project has connected, and what each employee may do with it
// (docs/architecture/integration-hub.md). Connecting a service stays with that service's module until it moves here;
// this file owns the catalog view and the per-employee access (off, read, write).
import { schema, withOrg } from "@uswah/db";
import { and, eq } from "drizzle-orm";
import { Router } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import { allowedCapabilities, catalog, providerInfo, type Provider } from "./integrations/catalog.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { recordInOrg } from "./org-log.js";

const { aiEmployees, integrationGrants: grants, integrations, projects } = schema;
const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

const grantBody = z.object({ level: z.enum(["read", "write"]), scope: z.record(z.string(), z.unknown()).default({}) }).strict();

export function integrationRoutes(db: Db) {
  const router = Router();
  const base = "/orgs/:orgId/projects/:projectId/integrations";
  const hasProject = async (orgId: string, projectId: string) =>
    isId(projectId) && (await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(and(eq(projects.id, projectId), eq(projects.organizationId, orgId))))).length > 0;

  // Everyone in the project sees what is connected and who may do what. Never a credential.
  router.get(base, requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    if (!(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Project not found");
    const found = await withOrg(db, orgId, async (tx) => ({
      connected: await tx.select({ provider: integrations.provider, accountLabel: integrations.accountLabel, status: integrations.status, scopes: integrations.scopes, checkedAt: integrations.checkedAt, createdAt: integrations.createdAt })
        .from(integrations).where(and(eq(integrations.projectId, projectId), eq(integrations.organizationId, orgId))),
      access: await tx.select({ employeeId: grants.employeeId, provider: grants.provider, level: grants.level, scope: grants.scope })
        .from(grants).where(and(eq(grants.projectId, projectId), eq(grants.organizationId, orgId))),
    }));
    res.json({
      providers: catalog.map((p) => ({
        id: p.id, name: p.name, connect: p.connect, available: p.available, scopeFields: p.scopeFields, capabilities: p.capabilities,
        connection: found.connected.find((c) => c.provider === p.id) ?? null,
      })),
      access: found.access,
    });
  });

  // Sets what one employee may do with a connected service. The service must be connected first.
  router.put(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    const input = parse(res, grantBody, req.body);
    if (!input) return;
    const info = providerInfo(provider);
    if (!info) return sendError(res, 404, "not_found", "Unknown service");
    if (!isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    const allowedKeys = info.scopeFields.map((f) => f.key);
    const unknown = Object.keys(input.scope).filter((key) => !allowedKeys.includes(key));
    if (unknown.length) return sendError(res, 400, "validation_failed", `This service has no limit called ${unknown.join(", ")}`);
    const result = await withOrg(db, orgId, async (tx) => {
      const [employee] = await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(and(eq(aiEmployees.id, employeeId), eq(aiEmployees.projectId, projectId), eq(aiEmployees.organizationId, orgId)));
      if (!employee) return "no_employee" as const;
      const [connection] = await tx.select({ status: integrations.status }).from(integrations)
        .where(and(eq(integrations.projectId, projectId), eq(integrations.provider, provider as Provider), eq(integrations.organizationId, orgId)));
      if (!connection) return "not_connected" as const;
      const values = { level: input.level, scope: input.scope };
      await tx.insert(grants).values({ employeeId, provider: provider as Provider, organizationId: orgId, projectId, ...values })
        .onConflictDoUpdate({ target: [grants.employeeId, grants.provider], set: values });
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_set", targetType: "project", targetId: projectId, details: { provider, employeeId, level: input.level } });
      return "ok" as const;
    });
    if (result === "no_employee") return sendError(res, 404, "not_found", "Employee not found");
    if (result === "not_connected") return sendError(res, 409, "not_connected", `${info.name} is not connected to this project`);
    res.json({ employeeId, provider, level: input.level, scope: input.scope, capabilities: allowedCapabilities(provider as Provider, input.level).map((c) => c.id) });
  });

  // Takes the access away (back to off).
  router.delete(`${base}/:provider/access/:employeeId`, requireRole(db, "admin"), async (req, res) => {
    const { orgId, projectId, provider, employeeId } = req.params as { orgId: string; projectId: string; provider: string; employeeId: string };
    if (!providerInfo(provider) || !isId(employeeId) || !(await hasProject(orgId, projectId))) return sendError(res, 404, "not_found", "Not found");
    await withOrg(db, orgId, async (tx) => {
      await tx.delete(grants).where(and(eq(grants.employeeId, employeeId), eq(grants.provider, provider as Provider), eq(grants.projectId, projectId), eq(grants.organizationId, orgId)));
      await recordInOrg(tx, orgId, res.locals.user, { action: "integration.access_removed", targetType: "project", targetId: projectId, details: { provider, employeeId } });
    });
    res.status(204).end();
  });

  return router;
}
