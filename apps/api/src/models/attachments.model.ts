// Database queries for attachments. Each runs inside the caller's tenant transaction.
import { schema } from "@uswah/db";
import { and, asc, count, eq, isNotNull, sum } from "drizzle-orm";
import { type Tx } from "../tools/types.js";

const { taskAttachments: files, tasks } = schema;

export const listed = { id: files.id, name: files.name, size: files.size, createdAt: files.createdAt, readable: isNotNull(files.text) };

export const own = (orgId: string, id: string) => and(eq(files.id, id), eq(files.organizationId, orgId));

export function findTask(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId)));
}

export function selectFiles(tx: Tx, orgId: string, taskId: string) {
  return tx.select(listed).from(files).where(and(eq(files.taskId, taskId), eq(files.organizationId, orgId))).orderBy(asc(files.createdAt));
}

export function lockTask(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ id: tasks.id }).from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.organizationId, orgId))).for("update");
}

export function countFiles(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ total: count() }).from(files).where(and(eq(files.taskId, taskId), eq(files.organizationId, orgId)));
}

export function sumFileSizes(tx: Tx, orgId: string) {
  return tx.select({ stored: sum(files.size) }).from(files).where(eq(files.organizationId, orgId));
}

export function insertFile(tx: Tx, orgId: string, taskId: string, name: string, content: Buffer, text: string | null, userId: string) {
  return tx.insert(files)
    .values({ organizationId: orgId, taskId, name: name, size: content.length, content, text, createdByUserId: userId })
    .returning(listed);
}

export function selectFileContent(tx: Tx, orgId: string, attachmentId: string) {
  return tx.select({ name: files.name, content: files.content }).from(files).where(own(orgId, attachmentId));
}

export function deleteFile(tx: Tx, orgId: string, attachmentId: string) {
  return tx.delete(files).where(own(orgId, attachmentId)).returning({ id: files.id });
}

export function selectFileTexts(tx: Tx, orgId: string, taskId: string) {
  return tx.select({ name: files.name, text: files.text }).from(files)
    .where(and(eq(files.taskId, taskId), eq(files.organizationId, orgId))).orderBy(asc(files.createdAt));
}
