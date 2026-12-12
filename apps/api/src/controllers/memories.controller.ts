// What an employee remembers: notes people write, added to every run of that employee (runs.service.ts).
import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { findEmployee, selectMemories, lockEmployee, countMemories, insertMemory, updateMemoryById, deleteMemoryById, findProject, lockProject, selectTeamMemories, countTeamMemories, insertTeamMemory, selectSuggestions, lockSuggestion, decideSuggestion, insertLearnedMemory } from "../models/memories.model.js";

/** Every memory goes into every prompt, so their number and length are limited. */
export const MAX_MEMORIES = 50;
/** The notes of a whole project (team notes), which every employee of it is given. */
export const MAX_TEAM_MEMORIES = 50;

const fields = {
  content: z.string().trim().min(1).max(1_000),
  type: z.enum(schema.memoryType.enumValues),
  pinned: z.boolean(),
};

const newMemory = z.strictObject({ content: fields.content, type: fields.type.default("fact"), pinned: fields.pinned.default(false) });

const accept = z.strictObject({ scope: z.enum(["employee", "team"]), content: fields.content.optional() });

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

  // Team notes: the same kind of note, kept for the project, so that every employee of it is given them.
  const listTeam = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => ((await findProject(tx, orgId, projectId)).length ? selectTeamMemories(tx, orgId, projectId) : null))
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data });
  };

  const addTeam = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newMemory, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      const [project] = await lockProject(tx, orgId, projectId);
      if (!project) return () => notFound(res, "Project");
      const [{ total }] = await countTeamMemories(tx, orgId, projectId);
      if (total >= MAX_TEAM_MEMORIES) return () => sendError(res, 409, "conflict", `A project can have ${MAX_TEAM_MEMORIES} team notes. Delete one first.`);
      const [created] = await insertTeamMemory(tx, orgId, projectId, input, res.locals.user.id);
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  };

  // What an employee may learn from a correction (see services/corrections.service.ts): nothing is remembered until a person accepts it.
  const listSuggestions = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => ((await findEmployee(tx, orgId, id)).length ? selectSuggestions(tx, orgId, id) : null))
      : null;
    if (!data) return notFound(res, "Employee");
    res.json({ data });
  };

  const acceptSuggestion = async (req: Request, res: Response) => {
    const { orgId, suggestionId } = req.params as { orgId: string; suggestionId: string };
    const input = parse(res, accept, req.body);
    if (!input) return;
    if (!isId(suggestionId)) return notFound(res, "Suggestion");
    await withOrg(db, orgId, async (tx) => {
      const [found] = await lockSuggestion(tx, orgId, suggestionId);
      if (!found) return () => notFound(res, "Suggestion");
      if (found.status !== "pending") return () => sendError(res, 409, "conflict", "This suggestion has already been decided");
      const content = input.content ?? found.content;
      const team = input.scope === "team";
      // The same locks and limits as adding a note by hand.
      if (team) {
        await lockProject(tx, orgId, found.projectId);
        const [{ total }] = await countTeamMemories(tx, orgId, found.projectId);
        if (total >= MAX_TEAM_MEMORIES) return () => sendError(res, 409, "conflict", `A project can have ${MAX_TEAM_MEMORIES} team notes. Delete one first.`);
      } else {
        await lockEmployee(tx, orgId, found.employeeId);
        const [{ total }] = await countMemories(tx, orgId, found.employeeId);
        if (total >= MAX_MEMORIES) return () => sendError(res, 409, "conflict", `An employee can remember ${MAX_MEMORIES} notes. Delete one first.`);
      }
      const [created] = await insertLearnedMemory(tx, orgId, { projectId: found.projectId, employeeId: team ? null : found.employeeId, content }, res.locals.user.id);
      await decideSuggestion(tx, orgId, suggestionId, "accepted", res.locals.user.id);
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  };

  const dismissSuggestion = async (req: Request, res: Response) => {
    const { orgId, suggestionId } = req.params as { orgId: string; suggestionId: string };
    if (!isId(suggestionId)) return notFound(res, "Suggestion");
    await withOrg(db, orgId, async (tx) => {
      const [found] = await lockSuggestion(tx, orgId, suggestionId);
      if (!found) return () => notFound(res, "Suggestion");
      if (found.status !== "pending") return () => sendError(res, 409, "conflict", "This suggestion has already been decided");
      await decideSuggestion(tx, orgId, suggestionId, "dismissed", res.locals.user.id);
      return () => res.status(204).end();
    }).then((respond) => respond());
  };

  return { listMemories, addMemory, updateMemory, deleteMemory, listTeam, addTeam, listSuggestions, acceptSuggestion, dismissSuggestion };
}
