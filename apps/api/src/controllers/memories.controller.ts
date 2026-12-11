// What an employee remembers: notes people write, added to every run of that employee (runs.service.ts).
import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { findEmployee, selectMemories, lockEmployee, countMemories, insertMemory, updateMemoryById, deleteMemoryById } from "../models/memories.model.js";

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

export function memoryController(db: Db) {
  const listMemories = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return null;
          return selectMemories(tx, orgId, id);
        })
      : null;
    if (!data) return notFound(res, "Employee");
    res.json({ data });
  };

  const addMemory = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, newMemory, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res, "Employee");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing the limit together.
      const [owner] = await lockEmployee(tx, orgId, id);
      if (!owner) return () => notFound(res, "Employee");
      const [{ total }] = await countMemories(tx, orgId, id);
      if (total >= MAX_MEMORIES) return () => sendError(res, 409, "conflict", `An employee can remember ${MAX_MEMORIES} notes. Delete one first.`);
      const [created] = await insertMemory(tx, orgId, id, input, owner.projectId, res.locals.user.id);
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  };

  const updateMemory = async (req: Request, res: Response) => {
    const { orgId, memoryId } = req.params as { orgId: string; memoryId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    const [updated] = isId(memoryId)
      ? await withOrg(db, orgId, (tx) => updateMemoryById(tx, orgId, memoryId, input))
      : [];
    if (!updated) return notFound(res, "Memory");
    res.json(updated);
  };

  const deleteMemory = async (req: Request, res: Response) => {
    const { orgId, memoryId } = req.params as { orgId: string; memoryId: string };
    const [gone] = isId(memoryId)
      ? await withOrg(db, orgId, (tx) => deleteMemoryById(tx, orgId, memoryId))
      : [];
    if (!gone) return notFound(res, "Memory");
    res.status(204).end();
  };

  return { listMemories, addMemory, updateMemory, deleteMemory };
}
