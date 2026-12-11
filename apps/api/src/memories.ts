// What an employee remembers: notes people write, added to every run of that employee (runs.ts).
import { schema, withOrg } from "@uswah/db";
import { and, count, desc, eq } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";

const { aiEmployees, memories } = schema;

/** Every memory goes into every prompt, so their number and length are limited. */
export const MAX_MEMORIES = 50;

const fields = {
  content: z.string().trim().min(1).max(1_000),
  type: z.enum(schema.memoryType.enumValues),
  pinned: z.boolean(),
};
const newMemory = z.strictObject({ content: fields.content, type: fields.type.default("fact"), pinned: fields.pinned.default(false) });
const changes = z.strictObject(fields).partial().refine((c) => Object.keys(c).length > 0, { message: "Nothing to change" });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function memoryRoutes(db: Db) {
  const router = Router();
  const employee = (orgId: string, id: string) => and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId));
  const memory = (orgId: string, id: string) => and(eq(memories.id, id), eq(memories.organizationId, orgId));

  router.get("/orgs/:orgId/employees/:id/memories", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return null;
          return tx.select().from(memories)
            .where(and(eq(memories.employeeId, id), eq(memories.organizationId, orgId)))
            .orderBy(desc(memories.pinned), desc(memories.createdAt));
        })
      : null;
    if (!data) return notFound(res, "Employee");
    res.json({ data });
  });

  router.post("/orgs/:orgId/employees/:id/memories", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, newMemory, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res, "Employee");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing the limit together.
      const [owner] = await tx.select({ projectId: aiEmployees.projectId }).from(aiEmployees).where(employee(orgId, id)).for("update");
      if (!owner) return () => notFound(res, "Employee");
      const [{ total }] = await tx.select({ total: count() }).from(memories).where(and(eq(memories.employeeId, id), eq(memories.organizationId, orgId)));
      if (total >= MAX_MEMORIES) return () => sendError(res, 409, "conflict", `An employee can remember ${MAX_MEMORIES} notes. Delete one first.`);
      const [created] = await tx.insert(memories)
        .values({ ...input, organizationId: orgId, projectId: owner.projectId, employeeId: id, createdBy: res.locals.user.id })
        .returning();
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  });

  router.patch("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), async (req, res) => {
    const { orgId, memoryId } = req.params as { orgId: string; memoryId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    const [updated] = isId(memoryId)
      ? await withOrg(db, orgId, (tx) => tx.update(memories)
          // Pinning is not an edit of the note.
          .set({ ...input, ...(input.content === undefined ? {} : { editedAt: new Date() }) })
          .where(memory(orgId, memoryId)).returning())
      : [];
    if (!updated) return notFound(res, "Memory");
    res.json(updated);
  });

  router.delete("/orgs/:orgId/memories/:memoryId", requireRole(db, "member"), async (req, res) => {
    const { orgId, memoryId } = req.params as { orgId: string; memoryId: string };
    const [gone] = isId(memoryId)
      ? await withOrg(db, orgId, (tx) => tx.delete(memories).where(memory(orgId, memoryId)).returning({ id: memories.id }))
      : [];
    if (!gone) return notFound(res, "Memory");
    res.status(204).end();
  });

  return router;
}
