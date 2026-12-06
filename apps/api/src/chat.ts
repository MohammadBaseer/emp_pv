// A private text chat between a person and an employee. The employee only answers: it has no tools here,
// so work that changes something still goes through a task. A reply counts like a run (usage.ts).
import { randomUUID } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./http.js";
import type { Embedder } from "./embeddings.js";
import { chooseKnowledge, describeKnowledge, PROMPT_BUDGET_CHARS } from "./knowledge-search.js";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "./memory-search.js";
import { createSearch } from "./semantic-index.js";
import type { Llm } from "./llm.js";
import { parse, requireRole, type Db } from "./organizations.js";
import { MICRO_PER_CENT, runCost, runsToday, spentThisMonth } from "./usage.js";

const { aiEmployees, chatMessages, jobDescriptionVersions: versions, knowledgeDocuments, memories, projects, usageRecords } = schema;

export const MAX_MESSAGE_CHARS = 4_000;
/** How much of the chat the employee is shown again with each message. */
const HISTORY_MESSAGES = 20;
const HISTORY_CHARS = 20_000;
const SHOWN_MESSAGES = 200;

const send = z.strictObject({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response) => sendError(res, 404, "not_found", "Employee not found");
const conflict = (res: Response, message: string) => sendError(res, 409, "conflict", message);
const visible = (m: typeof chatMessages.$inferSelect) => ({ id: m.id, sender: m.sender, content: m.content, createdAt: m.createdAt });

export function chatRoutes(db: Db, llm: Llm | undefined, dailyRunLimit: number, embedder?: Embedder) {
  const router = Router();
  // One message at a time for a person and an employee.
  const answering = new Set<string>();
  const employee = (orgId: string, id: string) => and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId));
  const mine = (orgId: string, employeeId: string, userId: string) =>
    and(eq(chatMessages.organizationId, orgId), eq(chatMessages.employeeId, employeeId), eq(chatMessages.userId, userId));

  router.get("/orgs/:orgId/employees/:id/chat", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return null;
          return tx.select().from(chatMessages).where(mine(orgId, id, res.locals.user.id)).orderBy(desc(chatMessages.createdAt)).limit(SHOWN_MESSAGES);
        })
      : null;
    if (!data) return notFound(res);
    res.json({ data: data.reverse().map(visible) });
  });

  router.post("/orgs/:orgId/employees/:id/chat", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const input = parse(res, send, req.body);
    if (!input) return;
    if (!isId(id)) return notFound(res);
    if (!llm) return sendError(res, 503, "llm_not_configured", "No AI model is configured. Set GEMINI_API_KEY for the API.");
    const userId: string = res.locals.user.id;
    const key = `${userId}:${id}`;
    if (answering.has(key)) return conflict(res, "Wait for the answer to your last message");
    answering.add(key);
    try {
      const replyId = randomUUID();
      const asked = new Date();
      const prepared = await withOrg(db, orgId, async (tx) => {
        // The same lock as starting a run, so the limits hold.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${orgId}))`);
        const [found] = await tx.select().from(aiEmployees).where(employee(orgId, id));
        if (!found) return { refuse: () => notFound(res) };
        const [project] = await tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt }).from(projects)
          .where(and(eq(projects.id, found.projectId), eq(projects.organizationId, orgId)));
        if (project?.archivedAt) return { refuse: () => conflict(res, "This project is archived. Restore it first.") };
        if (project?.stoppedAt) return { refuse: () => conflict(res, "The kill switch is on: no AI employee works in this project until an owner or admin turns it off") };
        if (found.status !== "active") return { refuse: () => conflict(res, `${found.name} is not active`) };
        const [job] = found.jobDescriptionId
          ? await tx.select().from(versions).where(and(eq(versions.jobDescriptionId, found.jobDescriptionId), eq(versions.status, "approved")))
          : [];
        if (!job) return { refuse: () => conflict(res, `${found.name} needs an approved job description first`) };
        if ((await runsToday(tx, orgId)) >= dailyRunLimit) {
          return { refuse: () => sendError(res, 429, "daily_limit", `The daily limit of ${dailyRunLimit} runs and chat replies is used up. It resets at midnight UTC.`) };
        }
        if (found.monthlyBudgetCents && (await spentThisMonth(tx, orgId, id)) >= found.monthlyBudgetCents * MICRO_PER_CENT) {
          return { refuse: () => sendError(res, 429, "budget_reached", `${found.name} has used this month's budget`) };
        }
        const allNotes = await tx.select({ id: memories.id, content: memories.content, pinned: memories.pinned }).from(memories)
          .where(and(eq(memories.employeeId, id), eq(memories.organizationId, orgId)))
          .orderBy(desc(memories.pinned), desc(memories.createdAt));
        const documents = await tx.select({ id: knowledgeDocuments.id, title: knowledgeDocuments.title, content: knowledgeDocuments.content }).from(knowledgeDocuments)
          .where(and(eq(knowledgeDocuments.projectId, found.projectId), eq(knowledgeDocuments.organizationId, orgId)))
          .orderBy(asc(knowledgeDocuments.createdAt));
        const recent = await tx.select({ sender: chatMessages.sender, content: chatMessages.content }).from(chatMessages)
          .where(mine(orgId, id, userId)).orderBy(desc(chatMessages.createdAt)).limit(HISTORY_MESSAGES);
        // Newest first until it is too long, then back in order.
        const history: string[] = [];
        for (let i = 0, used = 0; i < recent.length && (used += recent[i].content.length) <= HISTORY_CHARS; i++) {
          history.unshift(`${recent[i].sender === "user" ? "Teammate" : "You"}: ${recent[i].content}`);
        }
        const asked = [input.message, ...recent.filter((m) => m.sender === "user").map((m) => m.content)].join("\n");
        const search = createSearch(tx, embedder, orgId, found.projectId, asked);
        const given = describeKnowledge(chooseKnowledge(documents, asked, PROMPT_BUDGET_CHARS, await search.documents(documents)));
        const notes = chooseNotes(allNotes, asked, NOTES_BUDGET_CHARS, await search.notes(allNotes));
        await tx.insert(usageRecords).values({ runId: replyId, organizationId: orgId, projectId: found.projectId, employeeId: id });
        return {
          projectId: found.projectId,
          model: project?.model ?? llm.model,
          system: [
            `You are ${found.name}, ${found.title}. Follow your job description.`,
            "You are chatting with a teammate. Answer the newest message, briefly unless they ask for detail, in Markdown.",
            "In this chat you cannot send messages, browse, run code, create tasks or change anything. Never claim that you did. For work that must be done or kept, suggest creating a task for you.",
            ...given.system,
            job.contentMd,
          ].join("\n\n"),
          prompt: [
            describeNotes(notes, "What you remember (notes from your team; follow them where they apply):"),
            given.block,
            history.length && `Your chat so far:\n${history.join("\n\n")}`,
            `Newest message from your teammate:\n${input.message}`,
          ].filter(Boolean).join("\n\n"),
        };
      });
      if ("refuse" in prepared) return void prepared.refuse!();

      let answer: Awaited<ReturnType<Llm["generate"]>>;
      try {
        answer = await llm.generate({ system: prepared.system, prompt: prepared.prompt, model: prepared.model });
      } catch (error) {
        // Nothing is saved, so the person can send the same message again.
        return void sendError(res, 502, "llm_failed", (error as Error).message.slice(0, 500));
      }
      const saved = await withOrg(db, orgId, async (tx) => {
        await tx.update(usageRecords).set({ costMicroUsd: runCost(prepared.model, answer.inputTokens, answer.outputTokens) })
          .where(and(eq(usageRecords.runId, replyId), eq(usageRecords.organizationId, orgId)));
        const base = { organizationId: orgId, projectId: prepared.projectId, employeeId: id, userId };
        return tx.insert(chatMessages).values([
          { ...base, sender: "user", content: input.message, createdAt: asked },
          // Always after the question, also on a clock too coarse to tell them apart.
          { ...base, id: replyId, sender: "employee", content: answer.text || "I have no answer to that.", createdAt: new Date(Math.max(Date.now(), asked.getTime() + 1)) },
        ]).returning();
      });
      res.status(201).json({ data: saved.map(visible) });
    } finally {
      answering.delete(key);
    }
  });

  // Clears the person's own chat; what it cost stays recorded.
  router.delete("/orgs/:orgId/employees/:id/chat", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return false;
          await tx.delete(chatMessages).where(mine(orgId, id, res.locals.user.id));
          return true;
        })
      : false;
    if (!found) return notFound(res);
    res.status(204).end();
  });

  return router;
}
