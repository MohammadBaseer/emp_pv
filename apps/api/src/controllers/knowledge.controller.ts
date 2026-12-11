// A project's documents: text people add, given to every run in the project (runs.service.ts).
import { withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { searchDocuments } from "../services/knowledge-search.service.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { PageError, type PageFetcher } from "../integrations/web-page.js";
import { findProject, selectSummaries, selectContents, findDocument, lockProject, insertDocument, findDocumentProject, updateDocumentById, deleteDocumentById } from "../models/knowledge.model.js";
import { MAX_DOCUMENTS, MAX_DOCUMENT_CHARS, MAX_PROJECT_CHARS, tooMuch } from "../services/knowledge.service.js";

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

export function knowledgeController(db: Db, readPage: PageFetcher) {
  const listDocuments = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const data = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findProject(tx, orgId, projectId)).length) return null;
          return selectSummaries(tx, orgId, projectId);
        })
      : null;
    if (!data) return notFound(res, "Project");
    res.json({ data, limits: { documents: MAX_DOCUMENTS, documentChars: MAX_DOCUMENT_CHARS, projectChars: MAX_PROJECT_CHARS } });
  };

  const searchProjectDocuments = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, searchQuery, req.query);
    if (!input) return;
    const rows = isId(projectId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findProject(tx, orgId, projectId)).length) return null;
          return selectContents(tx, orgId, projectId);
        })
      : null;
    if (!rows) return notFound(res, "Project");
    const { hits, terms } = searchDocuments(rows, input.q);
    res.json({ data: hits.map((h) => ({ id: rows[h.doc].id, title: rows[h.doc].title, snippet: h.snippet })), terms });
  };

  const readFromUrl = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, fromUrl, req.body);
    if (!input) return;
    const found = isId(projectId)
      ? await withOrg(db, orgId, (tx) => findProject(tx, orgId, projectId))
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
  };

  const getDocument = async (req: Request, res: Response) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const [found] = isId(documentId)
      ? await withOrg(db, orgId, (tx) => findDocument(tx, orgId, documentId))
      : [];
    if (!found) return notFound(res, "Document");
    res.json(found);
  };

  const createDocument = async (req: Request, res: Response) => {
    const { orgId, projectId } = req.params as { orgId: string; projectId: string };
    const input = parse(res, newDocument, req.body);
    if (!input) return;
    if (!isId(projectId)) return notFound(res, "Project");
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two requests from passing a limit together.
      const [owner] = await lockProject(tx, orgId, projectId);
      if (!owner) return () => notFound(res, "Project");
      const problem = await tooMuch(tx, orgId, projectId, input.content);
      if (problem) return () => sendError(res, 409, "conflict", problem);
      const [created] = await insertDocument(tx, orgId, projectId, input, res.locals.user.id);
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  };

  const updateDocument = async (req: Request, res: Response) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const input = parse(res, changes, req.body);
    if (!input) return;
    if (!isId(documentId)) return notFound(res, "Document");
    await withOrg(db, orgId, async (tx) => {
      const [found] = await findDocumentProject(tx, orgId, documentId);
      if (!found) return () => notFound(res, "Document");
      await lockProject(tx, orgId, found.projectId);
      const problem = input.content === undefined ? undefined : await tooMuch(tx, orgId, found.projectId, input.content, documentId);
      if (problem) return () => sendError(res, 409, "conflict", problem);
      const [updated] = await updateDocumentById(tx, orgId, documentId, input);
      return () => (updated ? res.json(updated) : notFound(res, "Document"));
    }).then((respond) => respond());
  };

  const deleteDocument = async (req: Request, res: Response) => {
    const { orgId, documentId } = req.params as { orgId: string; documentId: string };
    const [gone] = isId(documentId)
      ? await withOrg(db, orgId, (tx) => deleteDocumentById(tx, orgId, documentId))
      : [];
    if (!gone) return notFound(res, "Document");
    res.status(204).end();
  };

  return { listDocuments, searchProjectDocuments, readFromUrl, getDocument, createDocument, updateDocument, deleteDocument };
}
