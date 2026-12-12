import { attachmentContext } from "./attachments.service.js";
import { schema, withOrg } from "@uswah/db";
import { type PgQueryResultHKT } from "drizzle-orm/pg-core";
import { type Llm } from "../config/llm.js";
import { type Embedder } from "../config/embeddings.js";
import { chooseKnowledge, describeKnowledge, PROMPT_BUDGET_CHARS } from "./knowledge-search.service.js";
import { describeBrief } from "./brief.service.js";
import { chooseNotes, describeNotes, NOTES_BUDGET_CHARS } from "./memory-search.service.js";
import { createSearch } from "./semantic-index.service.js";
import { type ToolRegistry } from "../tools/registry.js";
import { MICRO_PER_CENT, runsToday, spentThisMonth } from "./usage.service.js";
import { lockTask, lockOrganizationStarts, findProjectForRun, findLatestRun, selectRequestStatuses, findAssignee, findApprovedJob, findRunningRun, findPendingApproval, findEmployeeRunningRun, findPreviousAnswer, selectComments, selectSubtaskTitles, selectDecidedRequests, selectNotes, selectDocuments, findFeedbackSource, insertRun, insertRunJob, insertUsageRecord, markTaskInProgress } from "../models/runs.model.js";


export const APPROVED = ["approved", "edited_approved"];

/** What people decided, so that a later run builds on it and does not ask again. */
export function outcome(request: typeof schema.approvals.$inferSelect) {
  const asked = (request.editedPayload ?? request.payload).question;
  if (asked) return asked.answer ? `- You asked: "${asked.question}". The answer: ${asked.answer}` : `- You asked: "${asked.question}". Nobody answered it; carry on with what you can and say what you assumed`;
  const { issue, pull, memories: notes } = request.editedPayload ?? request.payload;
  const title = (issue ?? pull)?.title ?? notes?.map((n) => n.content).join("; ");
  const what = title ? `${request.summary} "${title}"` : request.summary;
  if (request.status === "expired") return `- ${what}: expired, nobody decided in time. Ask again only if the work is still needed`;
  if (!APPROVED.includes(request.status)) return `- ${what}: rejected`;
  // Outside work leaves a link; without one it may not have happened.
  if ((issue || pull) && !request.resultUrl) return `- ${what}: approved, but it is not confirmed that it happened`;
  if (request.payload.automatic) return `- ${what}: saved`;
  return `- ${what}: approved and carried out${request.resultUrl ? ` (${request.resultUrl})` : ""}${pull ? "; not merged yet, so the branch is unchanged" : ""}`;
}

/** Why a run could not be started. The route shows it; other callers (a schedule, another employee) decide what to do. */
export interface StartProblem { status: number; code: string; message: string }

export type Started = { run: typeof schema.taskRuns.$inferSelect } | { problem: StartProblem };

export type RunTx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];

export const fail = (status: number, code: string, message: string): { problem: StartProblem } => ({ problem: { status, code, message } });

/**
 * Starts a run of a task inside an open transaction: every check a person's "Start" passes (project open, employee active
 * with an approved job description, limits, budget) and the prompt, saved so the run can be repeated. `userId` is who
 * asked, or null when a rule did.
 */
export function createRunStarter({ registry, llm, dailyRunLimit, embedder }: { registry: ToolRegistry; llm: Llm; dailyRunLimit: number; embedder?: Embedder }) {
  return async function startRun(tx: RunTx, orgId: string, taskId: string, options: { continue?: boolean }, userId: string | null): Promise<Started> {
      // One start at a time per organization, so concurrent requests cannot slip past a limit.
      await lockOrganizationStarts(tx, orgId);
      // The row lock stops two requests from starting two runs.
      const [task] = await lockTask(tx, orgId, taskId);
      if (!task) return fail(404, "not_found", "Task not found");
      const [project] = await findProjectForRun(tx, orgId, task.projectId);
      if (project?.archivedAt) return fail(409, "conflict", "This project is archived. Restore it first.");
      if (project?.stoppedAt) return fail(409, "conflict", "The kill switch is on: no AI employee works in this project until an owner or admin turns it off");
      if (task.status === "done" || (task.status === "needs_review" && !options.continue)) return fail(409, "conflict", "Review or reopen the task first");
      if (options.continue) {
        const [latest] = await findLatestRun(tx, orgId, taskId);
        const asked = latest ? await selectRequestStatuses(tx, orgId, latest.id) : [];
        if (!asked.some((a) => APPROVED.includes(a.status))) return fail(409, "conflict", "There is no newly approved request to continue from");
      }
      const [employee] = task.assigneeEmployeeId
        ? await findAssignee(tx, orgId, task.assigneeEmployeeId)
        : [];
      if (!employee || employee.status !== "active") return fail(409, "conflict", "Assign the task to an active employee");
      const [job] = employee.jobDescriptionId
        ? await findApprovedJob(tx, orgId, employee.jobDescriptionId)
        : [];
      if (!job) return fail(409, "conflict", `${employee.name} needs an approved job description first`);

      const [running] = await findRunningRun(tx, orgId, taskId);
      if (running) return fail(409, "conflict", "A run is already in progress");
      const [pending] = await findPendingApproval(tx, orgId, taskId);
      if (pending) return fail(409, "conflict", "Approve or reject the pending request first");

      if ((await runsToday(tx, orgId)) >= dailyRunLimit) {
        return fail(429, "daily_limit", `The daily limit of ${dailyRunLimit} runs is used up. It resets at midnight UTC.`);
      }
      // No budget, or 0, means no limit.
      if (employee.monthlyBudgetCents) {
        // A running run has no cost yet, so a budgeted employee works on one task at a time.
        const [busy] = await findEmployeeRunningRun(tx, orgId, employee.id);
        if (busy) return fail(409, "conflict", `${employee.name} is already working on a task`);
        if ((await spentThisMonth(tx, orgId, employee.id)) >= employee.monthlyBudgetCents * MICRO_PER_CENT) {
          return fail(429, "budget_reached", `${employee.name} has used this month's budget`);
        }
      }

      const [previous] = await findPreviousAnswer(tx, orgId, taskId);
      const comments = await selectComments(tx, orgId, taskId);
      const subtasks = await selectSubtaskTitles(tx, orgId, taskId);
      const decided = await selectDecidedRequests(tx, orgId, taskId);
      const allNotes = await selectNotes(tx, orgId, employee.id, task.projectId);
      const documents = await selectDocuments(tx, orgId, task.projectId);
      const asked = [task.title, task.descriptionMd, ...comments.map((c) => c.bodyMd)].join("\n");
      // By words, and by meaning too when there are more documents or notes than fit.
      const search = createSearch(tx, embedder, orgId, task.projectId, asked);
      const picked = chooseKnowledge(documents, asked, PROMPT_BUDGET_CHARS, await search.documents(documents));
      const given = describeKnowledge(picked);
      const notes = chooseNotes(allNotes, asked, NOTES_BUDGET_CHARS, await search.notes(allNotes));
      // What people wrote for this run. A tool may rely on it; it never includes what a model or a web page produced,
      // so comments written by employees are left out.
      // A task made from feedback has an outsider's words as its title and description, so those do not count either.
      // Nor do a subtask's: an employee wrote them (only employees make subtasks), perhaps from something it read.
      const [fromFeedback] = await findFeedbackSource(tx, orgId, taskId);
      const notOurs = !!fromFeedback || !!task.parentTaskId;
      const byPeople = [...(notOurs ? [] : [task.title, task.descriptionMd]), ...comments.filter((c) => !c.authorEmployeeId).map((c) => c.bodyMd)].join("\n");
      const trusted = [byPeople, job.contentMd, ...notes.given.map((n) => n.content), ...picked.map((d) => d.text)].join("\n");
      const offers: { name: string; settings: Record<string, string>; instruction: string }[] = [];
      for (const tool of registry.all) {
        const offer = await tool.offer(tx, { orgId, employeeId: employee.id }, trusted);
        if (offer) offers.push({ name: tool.definition.name, ...offer });
      }
      const attached = await attachmentContext(tx, orgId, taskId);
      const input = {
        tools: Object.fromEntries(offers.map((o) => [o.name, o.settings])),
        ...(attached ? { attachments: attached.names } : {}),
        ...(given.titles.length ? { documents: given.titles } : {}),
        ...(notes.left ? { notes: { given: notes.given.length, total: allNotes.length } } : {}),
        ...(search.used ? { meaning: true } : {}),
        ...(notOurs ? { outside: true } : {}),
        model: project?.model ?? llm.model,
        system: [
          `You are ${employee.name}, ${employee.title}. Follow your job description.`,
          "You cannot send messages, run code or change anything yourself, and you cannot browse the web except as a tool below says. Never claim that you did.",
          ...offers.map((o) => o.instruction),
          ...(employee.autonomy !== "suggest" && offers.some((o) => registry.get(o.name)?.unasked)
            ? ["Subtasks and notes you ask for are usually saved without waiting for a person, so do not write that they wait for approval."]
            : []),
          "Your answer is a written draft for your team to review, in Markdown. Nothing in it has been carried out.",
          "Never write that something was implemented, deployed, sent, tested or completed. Write what you propose and what a person still has to do.",
          "Say clearly what you could not do or had to assume.",
          ...given.system,
          job.contentMd,
        ].join("\n\n"),
        prompt: [
          `Task: ${task.title}`,
          task.descriptionMd,
          attached?.block,
          describeBrief(project?.brief),
          describeNotes(notes, "What you remember (notes from your team; follow them where they apply to this task):"),
          given.block,
          previous?.resultMd && `Your previous answer:\n${previous.resultMd}`,
          subtasks.length && `Subtasks that already exist:\n${subtasks.map((s) => `- ${s.title}`).join("\n")}`,
          decided.length && `Requests already decided for this task (do not ask for the same thing again):\n${decided.map(outcome).join("\n")}`,
          options.continue && "Your request was approved or your question was answered. Carry on with what is left of the task. If nothing is left, say so.",
          comments.length && `Comments from your team, oldest first:\n${comments.map((c) => `- ${c.bodyMd}`).join("\n")}`,
        ].filter(Boolean).join("\n\n"),
      };
      const [run] = await insertRun(tx, orgId, taskId, employee.id, input.model, input, userId);
      await insertRunJob(tx, orgId, run.id);
      await insertUsageRecord(tx, orgId, task.projectId, employee.id, run.id);
      await markTaskInProgress(tx, orgId, taskId);
      return { run };

  };
}
