// A project's documents: text people add, given to every run in the project (runs.ts).
import { schema, withOrg } from "@uswah/db";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import { searchDocuments } from "./services/knowledge-search.service.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import type { Tx } from "./tools/types.js";
import { PageError, type PageFetcher } from "./integrations/web-page.js";

const { knowledgeDocuments: documents, projects } = schema;

/** A run is given at most `PROMPT_BUDGET_CHARS` of them (knowledge-search.ts): all, while they fit, else the best matches. */
export const MAX_DOCUMENTS = 50;
export const MAX_DOCUMENT_CHARS = 20_000;
export const MAX_PROJECT_CHARS = 200_000;

const fields = {
  title: z.string().trim().min(1).max(200),
  content: z.string().trim().min(1).max(MAX_DOCUMENT_CHARS),
};
const newDocument = z.strictObject(fields);
const fromUrl = z.strictObject({ url: z.string().trim().min(1).max(2000) });
const searchQuery = z.strictObject({ q: z.string().trim().min(1).max(200) });
const changes = z.strictObject(fields).partial().refine((c) => Object.keys(c).length > 0, { message: "Nothing to change" });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);
/** What a list shows; the text itself is loaded one document at a time. */
const summary = {
  id: documents.id, title: documents.title, createdAt: documents.createdAt, updatedAt: documents.updatedAt,
  chars: sql<number>`char_length(${documents.content})`.mapWith(Number),
};


/** Why `content` does not fit next to the project's other documents, if it does not. */
async function tooMuch(tx: Tx, orgId: string, projectId: string, content: string, replacing?: string) {
  const others = await tx.select({ chars: summary.chars }).from(documents)
    .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId), replacing ? ne(documents.id, replacing) : undefined));
  if (!replacing && others.length >= MAX_DOCUMENTS) return `A project can have ${MAX_DOCUMENTS} documents. Delete one first.`;
  const used = others.reduce((total, d) => total + d.chars, 0);
  if (used + content.length > MAX_PROJECT_CHARS) {
    return `The documents of a project can hold ${MAX_PROJECT_CHARS} characters together; ${MAX_PROJECT_CHARS - used} are free.`;
  }
  return undefined;
}

export function knowledgeRoutes(db: Db, readPage: PageFetcher) {
  const router = Router();
  const project = (orgId: string, id: string) => and(eq(projects.id, id), eq(projects.organizationId, orgId));
  const document = (orgId: string, id: string) => and(eq(documents.id, id), eq(documents.organizationId, orgId));

  router.get("/orgs/:orgId/projects/:projectId/documents", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId))).length) return null;
          return tx.select(summary).from(documents)
            .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId)))
            .orderBy(asc(documents.createdAt));
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data, limits: { documents: MAX_DOCUMENTS, documentChars: MAX_DOCUMENT_CHARS, projectChars: MAX_PROJECT_CHARS } });
  });

  // The search box: the best passage of each document that matches, best document first.
  router.get("/orgs/:orgId/projects/:projectId/documents/search", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, searchQuery, req.query);
    if (!input) return;
    const rows = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId))).length) return null;
          return tx.select({ id: documents.id, title: documents.title, content: documents.content }).from(documents)
            .where(and(eq(documents.organizationId, orgId), eq(documents.projectId, projectId)))
            .orderBy(asc(documents.createdAt));
        })
      : null;
    if (!rows) return notFound(res, "Project");
    const { hits, terms } = searchDocuments(rows, input.q);
    res.json({ data: hits.map((h) => ({ id: rows[h.doc].id, title: rows[h.doc].title, snippet: h.snippet })), terms });
  });

  // Reads a page for the form; nothing is saved until the person saves the document.
  router.post("/orgs/:orgId/projects/:projectId/documents/from-url", requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, fromUrl, req.body);
    if (!input) return;
    const found = isId(projectId)
      ? await withOrg(db, orgId, (tx) => tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId)))
      : [];
    if (!found.length) return notFound(res, "Project");
    try {
      const page = await readPage(input.url);
      // More than a document can hold is still shown, so that the person can cut it down.
      res.json({ title: page.title.slice(0, 200), content: page.content.slice(0, MAX_DOCUMENT_CHARS * 5) });
    } catch (error) {
      // Only what we wrote ourselves is shown; anything else is not passed on.
      sendError(res, 422, "page_unreadable", error instanceof PageError ? error.message : "The page could not be read.");
    }
  });

  router.get("/orgs/:orgId/documents/:documentId", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const [found] = isId(documentId)
      ? await withOrg(db, orgId, (tx) => tx.select().from(documents).where(document(orgId, documentId)))
      : [];
    if (!found) return notFound(res, "Document");
    res.json(found);
  });

  router.post("/orgs/:orgId/projects/:projectId/documents", requireRole(db, "member"), async (req, res) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newDocument, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing a limit together.
      const [owner] = await tx.select({ id: projects.id }).from(projects).where(project(orgId, projectId)).for("update");
      if (!owner) return () => notFound(res, "Project");
      const problem = await tooMuch(tx, orgId, projectId, input.content);
      if (problem) return () => sendError(res, 409, "conflict", problem);
      const [created] = await tx.insert(documents)
        .values({ ...input, organizationId: orgId, projectId, createdBy: res.locals.user.id })
        .returning();
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  });

  router.patch("/orgs/:orgId/documents/:documentId", requireRole(db, "member"), async (req, res) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(documentId)) return notFound(res, "Document");
    await withOrg(db, orgId, async (tx) => {
      const [found] = await tx.select({ projectId: documents.projectId }).from(documents).where(document(orgId, documentId));
      if (!found) return () => notFound(res, "Document");
      await tx.select({ id: projects.id }).from(projects).where(project(orgId, found.projectId)).for("update");
      const problem = input.content === undefined ? undefined : await tooMuch(tx, orgId, found.projectId, input.content, documentId);
      if (problem) return () => sendError(res, 409, "conflict", problem);
      const [updated] = await tx.update(documents).set(input).where(document(orgId, documentId)).returning();
      return () => (updated ? res.json(updated) : notFound(res, "Document"));
    }).then((respond) => respond());
  });

  router.delete("/orgs/:orgId/documents/:documentId", requireRole(db, "member"), async (req, res) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const [gone] = isId(documentId)
      ? await withOrg(db, orgId, (tx) => tx.delete(documents).where(document(orgId, documentId)).returning({ id: documents.id }))
      : [];
    if (!gone) return notFound(res, "Document");
    res.status(204).end();
  });

  return router;
}
