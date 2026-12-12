// A private text chat between a person and an employee. The employee only answers. Its one tool, suggest_task, changes
// nothing: the suggestion is shown on the reply and the person decides whether to create the task. A reply counts like a run (usage.service.ts).
import { randomUUID } from "node:crypto";
import { schema, withOrg } from "@uswah/db";
import { type Response, type Request } from "express";
import { z } from "zod";
import { sendError } from "../utils/http.js";
import { type Embedder } from "../config/embeddings.js";
import { chooseKnowledge, describeKnowledge, PROMPT_BUDGET_CHARS } from "../services/knowledge-search.service.js";
import { describeBrief } from "../services/brief.service.js";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "../services/memory-search.service.js";
import { createSearch } from "../services/semantic-index.service.js";
import { type Llm } from "../config/llm.js";
import { parse } from "../utils/validate.js";
import { type Db } from "../utils/db.js";
import { MICRO_PER_CENT, runCost, runsToday, spentThisMonth } from "../services/usage.service.js";
import { findEmployee, selectCurrent, lockOrganizationStarts, selectEmployee, findProject, findApprovedJob, selectNotes, selectDocuments, selectRecent, insertUsageRecord, saveCost, insertExchange, deleteCurrent, archiveCurrent, selectArchived, deleteArchived } from "../models/chat.model.js";
import { MAX_MESSAGE_CHARS, HISTORY_MESSAGES, HISTORY_CHARS, SHOWN_MESSAGES, ARCHIVE_MESSAGES, suggestTool, readSuggestion } from "../services/chat.service.js";

const send = z.strictObject({ message: z.string().trim().min(1).max(MAX_MESSAGE_CHARS) });

const isId = (value: unknown): value is string => z.uuid().safeParse(value).success;

const notFound = (res: Response) => sendError(res, 404, "not_found", "Employee not found");

const conflict = (res: Response, message: string) => sendError(res, 409, "conflict", message);

const visible = (m: typeof schema.chatMessages.$inferSelect) => ({ id: m.id, sender: m.sender, content: m.content, suggestion: m.suggestion, createdAt: m.createdAt });

export function chatController(db: Db, llm: Llm | undefined, dailyRunLimit: number, embedder?: Embedder) {
  // One message at a time for a person and an employee.
  const answering = new Set<string>();

  const getChat = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const data = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return null;
          return selectCurrent(tx, orgId, id, res.locals.user.id, SHOWN_MESSAGES);
        })
      : null;
    if (!data) return notFound(res);
    res.json({ data: data.reverse().map(visible) });
  };

  const sendMessage = async (req: Request, res: Response) => {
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
        await lockOrganizationStarts(tx, orgId);
        const [found] = await selectEmployee(tx, orgId, id);
        if (!found) return { refuse: () => notFound(res) };
        const [project] = await findProject(tx, orgId, found.projectId);
        if (project?.archivedAt) return { refuse: () => conflict(res, "This project is archived. Restore it first.") };
        if (project?.stoppedAt) return { refuse: () => conflict(res, "The kill switch is on: no AI employee works in this project until an owner or admin turns it off") };
        if (found.status !== "active") return { refuse: () => conflict(res, `${found.name} is not active`) };
        const [job] = found.jobDescriptionId
          ? await findApprovedJob(tx, orgId, found.jobDescriptionId)
          : [];
        if (!job) return { refuse: () => conflict(res, `${found.name} needs an approved job description first`) };
        if ((await runsToday(tx, orgId)) >= dailyRunLimit) {
          return { refuse: () => sendError(res, 429, "daily_limit", `The daily limit of ${dailyRunLimit} runs and chat replies is used up. It resets at midnight UTC.`) };
        }
        if (found.monthlyBudgetCents && (await spentThisMonth(tx, orgId, id)) >= found.monthlyBudgetCents * MICRO_PER_CENT) {
          return { refuse: () => sendError(res, 429, "budget_reached", `${found.name} has used this month's budget`) };
        }
        const allNotes = await selectNotes(tx, orgId, id, found.projectId);
        const documents = await selectDocuments(tx, orgId, found.projectId);
        const recent = await selectRecent(tx, orgId, id, userId, HISTORY_MESSAGES);
        // Newest first until it is too long, then back in order.
        const history: string[] = [];
        for (let i = 0, used = 0; i < recent.length && (used += recent[i].content.length) <= HISTORY_CHARS; i++) {
          history.unshift(`${recent[i].sender === "user" ? "Teammate" : "You"}: ${recent[i].content}`);
        }
        const asked = [input.message, ...recent.filter((m) => m.sender === "user").map((m) => m.content)].join("\n");
        const search = createSearch(tx, embedder, orgId, found.projectId, asked);
        const given = describeKnowledge(chooseKnowledge(documents, asked, PROMPT_BUDGET_CHARS, await search.documents(documents)));
        const notes = chooseNotes(allNotes, asked, NOTES_BUDGET_CHARS, await search.notes(allNotes));
        await insertUsageRecord(tx, orgId, found.projectId, id, replyId);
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
        await saveCost(tx, orgId, replyId, runCost(prepared.model, answer.inputTokens, answer.outputTokens));
        const base = { organizationId: orgId, projectId: prepared.projectId, employeeId: id, userId };
        return insertExchange(tx, base, input.message, asked, replyId, answer.text, suggestion);
      });
      if (streaming) {
        emit("done", { data: saved.map(visible) });
        return void res.end();
      }
      res.status(201).json({ data: saved.map(visible) });
    } finally {
      answering.delete(key);
    }
  };

  const clearChat = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return false;
          await deleteCurrent(tx, orgId, id, res.locals.user.id);
          return true;
        })
      : false;
    if (!found) return notFound(res);
    res.status(204).end();
  };

  const archiveChat = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const userId: string = res.locals.user.id;
    if (isId(id) && answering.has(`${userId}:${id}`)) return conflict(res, "Wait for the answer to your last message");
    const archived = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return null;
          // One timestamp for the whole conversation: it is what groups the archive.
          const rows = await archiveCurrent(tx, orgId, id, userId);
          return rows.length;
        })
      : null;
    if (archived === null) return notFound(res);
    res.json({ archived });
  };

  const getArchive = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const rows = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return null;
          return selectArchived(tx, orgId, id, res.locals.user.id, ARCHIVE_MESSAGES);
        })
      : null;
    if (!rows) return notFound(res);
    const groups = new Map<string, (typeof rows)[number][]>();
    for (const row of rows) {
      const key = row.archivedAt!.toISOString();
      groups.set(key, [...(groups.get(key) ?? []), row]);
    }
    res.json({ data: [...groups].map(([archivedAt, messages]) => ({ archivedAt, messages: messages.map(visible) })) });
  };

  const deleteArchive = async (req: Request, res: Response) => {
    const { orgId, id } = req.params as { orgId: string; id: string };
    const found = isId(id)
      ? await withOrg(db, orgId, async (tx) => {
          if (!(await findEmployee(tx, orgId, id)).length) return false;
          await deleteArchived(tx, orgId, id, res.locals.user.id);
          return true;
        })
      : false;
    if (!found) return notFound(res);
    res.status(204).end();
  };

  return { getChat, sendMessage, clearChat, archiveChat, getArchive, deleteArchive };
}
