// Files on a task. Text, PDF and Word files are also read, and the assigned employee gets their text on its runs.
// A file is only ever sent back as a download, never shown as a page, so nothing in it can run in the browser.
import { withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { findTask, selectFiles, lockTask, countFiles, sumFileSizes, insertFile, selectFileContent, deleteFile } from "../models/attachments.model.js";
import { MAX_FILES_PER_TASK, MAX_BYTES_PER_ORG, readText } from "../services/attachments.service.js";

const query = z.strictObject({
  // The name only: no folders, and nothing that could break a header.
  // eslint-disable-next-line no-control-regex -- control characters are what is refused
  name: z.string().trim().min(1).max(200).regex(/^[^/\\\u0000-\u001f]+$/, "Give the file's name, without folders"),
});

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response, what: string) => sendError(res, 404, "not_found", `${what} not found`);

export function attachmentController(db: Db) {
  const listAttachments = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const data = isId(taskId)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findTask(tx, orgId, taskId)).length) return null;
          return selectFiles(tx, orgId, taskId);
        })
      : null;
    if (!data) return notFound(res, "Task");
    res.json({ data });
  };

  const uploadAttachment = async (req: Request, res: Response) => {
    const { orgId, taskId } = req.params as { orgId: string; taskId: string };
    const input = parse(res, query, req.query);
    if (!input) return;
    // Bytes only when sent as such; any other content type leaves something else here.
    const content = req.body as unknown;
    if (typeof content !== "object" || Array.isArray(content) || !Buffer.isBuffer(content) || !content.length) return sendError(res, 400, "validation_failed", "Send the file as application/octet-stream");
    if (!isId(taskId)) return notFound(res, "Task");
    const text = await readText(input.name, content);
    await withOrg(db, orgId, async (tx) => {
      // The row lock keeps two uploads from passing the limit together.
      const [task] = await lockTask(tx, orgId, taskId);
      if (!task) return () => notFound(res, "Task");
      const [{ total }] = await countFiles(tx, orgId, taskId);
      if (total >= MAX_FILES_PER_TASK) return () => sendError(res, 409, "conflict", `A task can have ${MAX_FILES_PER_TASK} files. Remove one first.`);
      const [{ stored }] = await sumFileSizes(tx, orgId);
      if (Number(stored ?? 0) + content.length > MAX_BYTES_PER_ORG) return () => sendError(res, 409, "conflict", "Your organization's file storage is full (500 MB). Remove some files first.");
      const [created] = await insertFile(tx, orgId, taskId, input.name, content, text, res.locals.user.id);
      return () => res.status(201).json(created);
    }).then((respond) => respond());
  };

  const downloadAttachment = async (req: Request, res: Response) => {
    const { orgId, attachmentId } = req.params as { orgId: string; attachmentId: string };
    const [file] = isId(attachmentId)
      ? await withOrg(db, orgId, (tx) => selectFileContent(tx, orgId, attachmentId))
      : [];
    if (!file) return notFound(res, "File");
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, "%27")}`);
    res.end(Buffer.from(file.content));
  };

  const deleteAttachment = async (req: Request, res: Response) => {
    const { orgId, attachmentId } = req.params as { orgId: string; attachmentId: string };
    const [gone] = isId(attachmentId)
      ? await withOrg(db, orgId, (tx) => deleteFile(tx, orgId, attachmentId))
      : [];
    if (!gone) return notFound(res, "File");
    res.status(204).end();
  };

  return { listAttachments, uploadAttachment, downloadAttachment, deleteAttachment };
}
