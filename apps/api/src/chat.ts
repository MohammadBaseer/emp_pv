// A private text chat between a person and an employee. The employee only answers. Its one tool, suggest_task, changes
// nothing: the suggestion is shown on the reply and the person decides whether to create the task. A reply counts like a run (usage.ts).
import { randomUUID } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { Router, type Response } from "express";
import { z } from "zod";
import { sendError } from "./utils/http.js";
import type { Embedder } from "./config/embeddings.js";
import { chooseKnowledge, describeKnowledge, PROMPT_BUDGET_CHARS } from "./services/knowledge-search.service.js";
import { describeBrief } from "./services/brief.service.js";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "./services/memory-search.service.js";
import { createSearch } from "./services/semantic-index.service.js";
import type { Llm } from "./config/llm.js";
import { parse } from "./utils/validate.js";
import { requireRole } from "./middleware/require-role.js";
import { type Db } from "./utils/db.js";
import { MICRO_PER_CENT, runCost, runsToday, spentThisMonth } from "./services/usage.service.js";

const { aiEmployees, chatMessages, jobDescriptionVersions: versions, knowledgeDocuments, memories, projects, usageRecords } = schema;

export const MAX_MESSAGE_CHARS = 4_000;
/** How much of the chat the employee is shown again with each message. */
const HISTORY_MESSAGES = 20;
const HISTORY_CHARS = 20_000;
const SHOWN_MESSAGES = 200;
const ARCHIVE_MESSAGES = 2_000;

const send = z.strictObject({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) });
const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;
const notFound = (res: Response) => sendError(res, 404, "not_found", "Employee not found");
const conflict = (res: Response, message: string) => sendError(res, 409, "conflict", message);
const visible = (m: typeof chatMessages.$inferSelect) => ({ id: m.id, sender: m.sender, content: m.content, suggestion: m.suggestion, createdAt: m.createdAt });

const SUGGEST = "suggest_task";
const suggestTool = {
  name: SUGGEST,
  description: "Suggest one task for yourself to the teammate you are chatting with. Nothing is created: they read your suggestion and decide. Use it when work should be done or kept track of, not for plain answers.",
  parameters: {
    type: "object",
    properties: { title: { type: "string", description: "A short title" }, description: { type: "string", description: "What should be done" } },
    required: ["title"],
  },
};
/** The first usable suggestion from the model's calls; its text is cut and nothing else is trusted. */
function readSuggestion(calls: { name: string; args: Record<string, unknown> }[] | undefined) {
  const call = calls?.find((c) => c.name === SUGGEST);
  const text = (value: unknown, length: number) => (typeof value === "string" ? value.trim().slice(0, length) : "");
  const title = text(call?.args.title, 200);
  return title ? { title, description: text(call?.args.description, 5_000) } : undefined;
}

export function chatRoutes(db: Db, llm: Llm | undefined, dailyRunLimit: number, embedder?: Embedder) {
  const router = Router();
  // One message at a time for a person and an employee.
  const answering = new Set<string>();
  const employee = (orgId: string, id: string) => and(eq(aiEmployees.id, id), eq(aiEmployees.organizationId, orgId));
  const ofPerson = (orgId: string, employeeId: string, userId: string) =>
    and(eq(chatMessages.organizationId, orgId), eq(chatMessages.employeeId, employeeId), eq(chatMessages.userId, userId));

  // The conversation that is going on now. Archived ones are kept apart and the employee never sees them.
  const mine = (orgId: string, employeeId: string, userId: string) => and(ofPerson(orgId, employeeId, userId), isNull(chatMessages.archivedAt));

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
        const [project] = await tx.select({ model: projects.llmModel, archivedAt: projects.archivedAt, stoppedAt: projects.stoppedAt, brief: projects.briefMd }).from(projects)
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
            "In this chat you cannot send messages, browse, run code, create tasks or change anything. Never claim that you did. For work that must be done or kept, use the suggest_task tool: your teammate then decides whether the task is created, so never say it was created.",
            ...given.system,
            job.contentMd,
          ].join("\n\n"),
          prompt: [
            describeBrief(project?.brief),
            describeNotes(notes, "What you remember (notes from your team; follow them where they apply):"),
            given.block,
            history.length && `Your chat so far:\n${history.join("\n\n")}`,
            `Newest message from your teammate:\n${input.message}`,
          ].filter(Boolean).join("\n\n"),
        };
      });
      if ("refuse" in prepared) return void prepared.refuse!();

      // `?stream=1`: the answer arrives piece by piece as server-sent events (delta, then done or error). Anything refused
      // above was answered as plain JSON, because nothing had been sent yet.
      const streaming = req.query.stream === "1";
      const emit = (event: string, data: unknown) => {
        if (!res.writableEnded && !res.destroyed) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      if (streaming) {
        res.status(200).set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" });
        res.flushHeaders();
      }
      let answer: Awaited<ReturnType<Llm["generate"]>>;
      try {
        const call = { system: prepared.system, prompt: prepared.prompt, model: prepared.model, tools: [suggestTool] };
        if (streaming && llm.stream) answer = await llm.stream(call, (text) => emit("delta", { text }));
        else {
          answer = await llm.generate(call);
          if (streaming) emit("delta", { text: answer.text });
        }
      } catch (error) {
        // Nothing is saved, so the person can send the same message again.
        const message = (error as Error).message.slice(0, 500);
        if (!streaming) return void sendError(res, 502, "llm_failed", message);
        emit("error", { message });
        return void res.end();
      }
      const suggestion = readSuggestion(answer.toolCalls);
      const saved = await withOrg(db, orgId, async (tx) => {
        await tx.update(usageRecords).set({ costMicroUsd: runCost(prepared.model, answer.inputTokens, answer.outputTokens) })
          .where(and(eq(usageRecords.runId, replyId), eq(usageRecords.organizationId, orgId)));
        const base = { organizationId: orgId, projectId: prepared.projectId, employeeId: id, userId };
        return tx.insert(chatMessages).values([
          { ...base, sender: "user", content: input.message, createdAt: asked },
          // Always after the question, also on a clock too coarse to tell them apart.
          { ...base, id: replyId, sender: "employee", content: answer.text || (suggestion ? "I suggest this task." : "I have no answer to that."), suggestion, createdAt: new Date(Math.max(Date.now(), asked.getTime() + 1)) },
        ]).returning();
      });
      if (streaming) {
        emit("done", { data: saved.map(visible) });
        return void res.end();
      }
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

  // Archives the person's current conversation: it leaves the chat and is kept, readable, in the archive. The next message starts afresh.
  router.post("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const userId: string = res.locals.user.id;
    if (isId(id) && answering.has(`${userId}:${id}`)) return conflict(res, "Wait for the answer to your last message");
    const archived = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return null;
          // One timestamp for the whole conversation: it is what groups the archive.
          const rows = await tx.update(chatMessages).set({ archivedAt: new Date() }).where(mine(orgId, id, userId)).returning({ id: chatMessages.id });
          return rows.length;
        })
      : null;
    if (archived === null) return notFound(res);
    res.json({ archived });
  });

  // The person's archived conversations with this employee, newest first.
  router.get("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "viewer"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const rows = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return null;
          return tx.select().from(chatMessages).where(and(ofPerson(orgId, id, res.locals.user.id), isNotNull(chatMessages.archivedAt)))
            .orderBy(desc(chatMessages.archivedAt), asc(chatMessages.createdAt)).limit(ARCHIVE_MESSAGES);
        })
      : null;
    if (!rows) return notFound(res);
    const groups = new Map<string, (typeof rows)[number][]>();
    for (const row of rows) {
      const key = row.archivedAt!.toISOString();
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    res.json({ data: [...groups].map(([archivedAt, messages]) => ({ archivedAt, messages: messages.map(visible) })) });
  });

  // Deletes the person's archived conversations with this employee for good.
  router.delete("/orgs/:orgId/employees/:id/chat/archive", requireRole(db, "member"), async (req, res) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await tx.select({ id: aiEmployees.id }).from(aiEmployees).where(employee(orgId, id))).length) return false;
          await tx.delete(chatMessages).where(and(ofPerson(orgId, id, res.locals.user.id), isNotNull(chatMessages.archivedAt)));
          return true;
        })
      : false;
    if (!found) return notFound(res);
    res.status(204).end();
  });

  return router;
}
