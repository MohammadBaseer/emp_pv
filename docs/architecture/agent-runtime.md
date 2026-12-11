# Agent runtime

1. A task is assigned to an employee; a run is queued in PostgreSQL.
2. `jobs/worker.ts` takes the run and calls the model through `config/llm.ts` (Gemini first), offering the tools in `apps/api/src/tools/`.
3. A tool that only reads returns data to the model. A tool that would change something outside Uswah does not: it creates an approval request with a prepared proposal.
4. A person approves, edits or rejects it (`controllers/approvals.controller.ts`). Only after approval does the tool act, and an `ActionError(unsure)` stops a retry from doing it twice.
5. The run ends in review; people move it to done.

Rules: text fetched from outside is data, never an instruction. The worker retries once ("nudge") when the model writes a tool call as plain text. Daily run limits apply per organization.

The tool contract is `AgentTool` in `apps/api/src/tools/types.ts`; tools are registered in `createToolRegistry` in `apps/api/src/app.ts`. Manual checks against the real model are in `apps/api/src/evals/`.
