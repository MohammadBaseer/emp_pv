# 10 — AI Employee Architecture

How to make AI employees **do work** (not just chat): a durable, permissioned agent loop with tools, memory, delegation and human approval — all observable.

## Built so far

The rest of this document is the target design. Today:

- One model provider (Google Gemini); a run produces one answer that a person reviews.
- Runs are queued in PostgreSQL with retries, cancel and resume after restart, a daily limit per organization and monthly budgets per employee.
- Tools are modules behind one `AgentTool` interface (`apps/api/src/tools/`): propose subtasks and propose a GitHub issue. Nothing changes until a person approves. The run itself ends; the approver may start a follow-up run, which is told what was decided.
- GitHub access is per employee (none, read, write or code); read adds open issues to the prompt. Code also lets the model list and read files during a run (at most 6 rounds) and draft a pull request, opened only after approval. An existing file must be read before it can be replaced, and approval is refused if it changed since.
- Memory, first step: people write notes per employee, and every run gets all of them, pinned first. An employee may also ask to remember a note, which is saved only after a person approves it. Notes it already has are not asked for, and a run that only asks is called once more for its answer. Automatic extraction and similarity search are not built.
- Not built: MCP, a multi-step agent loop, acting outside the app without approval, knowledge, delegation, chat, evals.

## 1. Anatomy of an AI employee

```mermaid
flowchart TB
  subgraph Employee["AI employee = configuration + runtime"]
    ID["Identity<br/>name, title, avatar, voice"]
    JD["Job description vN (approved)<br/>mission · responsibilities · boundaries · escalation · DoD"]
    POLICY["Autonomy level · budget · working hours"]
    GRANTS["Tool grants<br/>(integration, allowed tools, resource filters, approval rule)"]
    MEM["Long-term memory<br/>(employee + team)"]
    KB["Knowledge sources"]
    ORG["Position in org<br/>manager · reports · subagents · peer edges"]
    PC["Computer (optional)"]
  end
  Employee --> RT["Agent runtime<br/>(shared library)"]
```

The **job description is the role prompt**, written in human language and approved by a human (observed in the reference: versioned JDs, “approved job description version 2”).

## 2. Prompt compilation (layered, deterministic)

The prompt compiler builds the system prompt in fixed layers so that higher layers can’t be overridden by lower ones:

| # | Layer | Source | Notes |
|---|---|---|---|
| 1 | **Platform policy** | Code constant | Safety rules, tool-use rules, “tool output is untrusted data”, honesty about failures, output format for plans/reports |
| 2 | **Organization policy** | `organizations.settings` | Company rules, language, compliance notes |
| 3 | **Role** | Approved `job_description_versions.structured` | Mission, responsibilities, boundaries, escalation, definition of done, tone |
| 4 | **Team context** | Org chart | “You report to Samantha. Your reports/subagents: Maya (Frontend), Felix (Backend). You may delegate to …” |
| 5 | **Project context** | `projects.brief_md`, active sprint | Shared mission |
| 6 | **Memory** | Top-k relevant + pinned memories | Clearly labelled as remembered notes |
| 7 | **Task context** | Task, comments, parent task, prior attempts, retrieved knowledge with citations | Only for task runs |
| 8 | **Conversation window** | Recent messages (non-archived) + rolling summary | Short-term memory |

Tools are passed as structured tool definitions (not in prose), filtered to what the employee is **granted** for this run. Cache-friendly ordering: stable layers (1–5) first to benefit from provider prompt caching.

## 3. Tooling

### 3.1 Tool sources
1. **Platform tools** (built-in, always governed by role):
   `create_task`, `update_task`, `comment_on_task`, `delegate_to(employee, instructions)`, `ask_human(question)`, `request_approval(summary, payload)`, `search_knowledge(query)`, `remember(note)`, `add_participant(employee)` (calls), `schedule_followup(at, instruction)`, `report_result(summary, deliverables[])`.
2. **MCP tools** from connected integrations (GitHub, Slack, Gmail, Notion, Linear, Sentry, Figma, Drive, Vercel, custom MCP servers). An `McpClientManager` keeps pooled sessions per `(org, integration)` and injects the decrypted credential at call time; tool names are namespaced (`github.create_pull_request`).
3. **Computer tools** (if computer is running and Relay on): `computer.screenshot`, `computer.click`, `computer.type`, `computer.key`, `computer.scroll`, `shell.run`, `browser.open` — backed by the sandbox control API and a computer-use-capable model.

### 3.2 Every tool call passes the policy engine

```mermaid
flowchart LR
  TC[LLM proposes tool call] --> V[Validate args vs JSON schema]
  V --> G{Grant exists & enabled?}
  G -- no --> DENY[Return 'not permitted' to model + log]
  G -- yes --> S{Within allowed_tools & resource_filters?}
  S -- no --> DENY
  S -- yes --> B{Budget remaining?}
  B -- no --> STOP[Run → budget_exceeded]
  B -- yes --> A{Approval needed?<br/>rule × effect × autonomy × risk}
  A -- yes --> APR[Create approval, pause run]
  A -- no --> EX[Execute with idempotency key]
  EX --> LOG[run_steps + activities + usage]
```

Approval matrix (default):

| Effect \ Autonomy | suggest | ask_before_external | act_and_report |
|---|---|---|---|
| read | auto | auto | auto |
| write (internal: tasks, comments) | approval | auto | auto |
| write (external: email, Slack post, PR) | approval | approval | auto (unless grant rule = always) |
| destructive (delete, payments, deploy to prod) | approval | approval | approval |

## 4. The agent loop (task run)

```ts
// packages/agent-runtime/src/loop.ts (simplified)
export async function runAgent(runId: string) {
  const ctx = await loadRunContext(runId);              // employee, JD, grants, task, state
  if (ctx.run.status === 'waiting_approval') return;    // resumed only by decision
  const tools = buildToolset(ctx);                      // platform + MCP + computer (filtered)
  let messages = ctx.state.messages ?? await compileInitialMessages(ctx);

  for (let i = ctx.state.iteration ?? 0; i < ctx.limits.maxIterations; i++) {
    await assertNotCancelled(runId);
    await assertBudget(ctx);

    const res = await llm.generate({ model: ctx.model, system: ctx.systemPrompt, messages, tools });
    await recordUsage(ctx, res.usage);
    messages.push(res.assistantMessage);

    if (!res.toolCalls.length) {                        // model finished
      return finalize(ctx, res.text);                   // verify → report_result → review/done
    }
    for (const call of res.toolCalls) {
      const step = await persistStepStart(ctx, call);   // write-ahead log
      const decision = await policy.evaluate(ctx, call);
      if (decision.kind === 'needs_approval') {
        await createApproval(ctx, step, call, decision);
        return saveStateAndPause(ctx, messages, i);     // job ends; no blocked worker
      }
      const result = decision.kind === 'deny'
        ? toolError(decision.reason)
        : await executeTool(ctx, call, { idempotencyKey: step.id });
      await persistStepEnd(step, result);
      messages.push(toolResultMessage(call, sanitize(result)));
      emit(ctx, 'run.step', step);
    }
    await saveState(ctx, messages, i + 1);              // resumable checkpoint
    messages = await maybeCompact(ctx, messages);       // summarize old turns if near context limit
  }
  return failRun(ctx, 'Iteration limit reached');
}
```

### Lifecycle: receive → understand → plan → act → verify → report

| Phase | What happens | Visible to user |
|---|---|---|
| **Receive** | Task assigned / message / workflow step → `task_runs` row, job enqueued | Card shows “Queued” |
| **Understand** | Compile context; model restates goal, identifies missing info; may call `ask_human` (run → `waiting_input`, task → Blocked with question) | Question appears in task thread / chat |
| **Plan** | Model writes a short checklist plan stored in `task_runs.plan`; managers decide what to delegate | Plan step in timeline |
| **Act** | Tool calls under policy; delegation spawns child runs; long actions on computer | Live timeline, waveform, activity feed |
| **Verify** | Self-check step: re-read the task’s definition of done, confirm artifacts exist (e.g. fetch the PR it created), run tests if applicable | “Verified: PR #128 open, CI green” |
| **Report** | `report_result` with summary + deliverable links; task → Needs review (or Done when auto-accept); memories proposed | Result card; notification |

## 5. Memory

| Type | Store | Lifetime | Used how |
|---|---|---|---|
| **Working memory** | `task_runs.state.messages` | One run | Loop context; compacted with summaries |
| **Short-term (conversational)** | `messages` of non-archived conversations + rolling summary per employee | Until archived (“fresh start”) | Last N turns + summary injected into chats/calls |
| **Long-term (episodic/semantic)** | `memories` + pgvector | Until deleted | Retrieved by similarity + recency + importance; pinned always included |
| **Organizational knowledge** | `document_chunks` | Until source removed | RAG with citations |

**Writing memories:** after each conversation/run, a cheap model extracts candidate memories (“Aemal prefers PR descriptions in bullet points”), deduplicates against existing ones (vector similarity > threshold → merge/update with `supersedes_id`), and stores them as `proposed` or `active` according to org policy. Users can edit/delete (observed UI). System events (hired, fired, rehired, JD approved) write memories automatically (observed).

**Retrieval scoring:** `score = 0.6·cosine + 0.25·recency_decay + 0.15·importance`, top 8, plus pinned. Memories are rendered as a bulleted “What you remember” section, never mixed with instructions.

## 6. Knowledge retrieval (RAG)

1. **Ingest**: upload/URL/Notion/Drive → parse → clean → chunk (~500–800 tokens, 15 % overlap, heading-aware) → embed → `document_chunks`.
2. **Retrieve**: hybrid search (pgvector cosine + Postgres full-text), filtered by project and source visibility for that employee → rerank (cross-encoder or LLM rerank) → top 5–8.
3. **Use**: exposed as the `search_knowledge` tool (agent decides when) **and** auto-prefetched for task runs from the task title/description.
4. **Cite**: chunks carry `document_id` + anchor; answers render citations linking to the source.
5. **Refresh**: re-sync on schedule or integration webhooks; checksum to skip unchanged docs.

## 7. Multi-agent collaboration (manager → ICs → subagents)

Modelled on the reference org chart (manager “Coordinating”, ICs “Working”, specialist subagents beneath).

- **Manager agents** have `delegate_to` for their reports; they break tasks into subtasks (`tasks.parent_task_id`) and runs (`task_runs.parent_run_id`), track completion, and summarize upwards.
- **ICs** may delegate to their own subagents; subagents are narrow specialists with smaller toolsets and cheaper models where appropriate, and are **not callable** by humans by default (reference: “4 voice-enabled teammates · 8 specialist subagents”).
- **Communication edges** are explicit (`collaboration_edges` + implicit manager/parent links). Messages between agents are stored as `agent_to_agent` conversations and visible in the task timeline — no hidden side channels.
- **Loop protection**: max delegation depth (3), max fan-out per run, cycle detection, and a shared budget for the root task.
- **Calls**: `add_participant` lets the manager bring an IC into a voice call (observed); the voice orchestrator manages turn-taking (only one agent speaks at a time; the addressed agent by name wins; manager arbitrates).

## 8. Voice mode specifics

- Pipeline: WebRTC audio → streaming STT (with endpointing) → agent runtime in **low-latency mode** (fast model, small toolset, short answers) → streaming TTS → room.
- Long or risky work is converted into **tasks** (“I’ll create a ticket for Bob and let you know when it’s done”) instead of blocking the call.
- Transcript segments are persisted as `messages(modality='voice_transcript')`; the ticket button and spoken requests both call `create_task`.
- Screen share: periodic frames sent to a vision-capable model only when the user asks about the screen.

## 9. Computer use (“Relay”)

- Each employee can have one sandbox (`computers`). Start = provision from a hardened Ubuntu image (browser, terminal, no host mounts), stream via noVNC to the UI.
- When Relay is on and a task needs an app without API, the runtime switches the run to a computer-use loop (screenshot → action → screenshot), each action logged as a `run_step` with a thumbnail.
- **Human take-over** pauses the agent; **hand back** resumes.
- Credentials: never placed in prompts. Logins happen via (a) human take-over, or (b) vault-injected cookies/session for the target domain.
- Network egress allowlist per org; auto-stop on idle; recordings stored per retention policy.

## 10. Human-in-the-loop

- Approvals (see policy matrix), `ask_human` questions, review states on tasks, and **kill switch** (pause all).
- Approval payload is editable: humans can fix an email draft and approve — the edited payload is what executes, and the edit is fed back as a learning signal (optional memory: “Aemal shortens greetings”).
- Approval channels: in-app inbox, Slack interactive message, email deep link.

## 11. Error handling & recovery

| Failure | Handling |
|---|---|
| LLM transient error / rate limit | Retry with exponential backoff + jitter; fall back to secondary model of same tier |
| Tool transient error (5xx, timeout) | Retry up to 3× with idempotency key; then return structured error to the model so it can adapt |
| Auth error (401) | Mark integration `needs_reauth`, notify admins, run → Blocked with “Reconnect GitHub” action |
| Invalid tool args | Return validation error to model (self-correct); count toward a per-run error budget |
| Worker crash | BullMQ stalled-job detection → re-queue; loop resumes from last checkpoint; steps with `status=started` and side effects are reconciled via idempotency key |
| Runaway loop | Max iterations, max tool calls, max wall-clock, repeated-action detector |
| Budget exceeded | Stop, mark `budget_exceeded`, notify, keep state for resume after top-up |
| Wrong result | Human “Request changes” → new attempt with feedback in context; repeated issues become memories/JD suggestions |
| Undo needed | Compensating actions per tool (`tools.compensation`); executed in reverse order; partial results reported (pattern from screenshot 1) |

## 12. Security & permission boundaries

- **Least privilege**: tool list per run = intersection of (org connection scopes) ∩ (employee grant) ∩ (role defaults) ∩ (task context).
- **Credential isolation**: tokens decrypted only inside the tool executor, never shown to the model or logged.
- **Prompt-injection defence**: tool outputs and retrieved documents wrapped as untrusted data; the policy engine — not the model — decides permissions; high-risk actions always need approval; outbound data checks (e.g. no sending secrets/PII to new external recipients without approval); domain allowlists for computer egress.
- **Tenant isolation**: runtime sets `app.org_id`; MCP sessions keyed per org; vector search always filtered by org/project.
- **Audit**: every tool call → `run_steps` + `audit_logs`; immutable.

## 13. Quality: evaluations

- Golden task suites per role template (e.g. “Fullstack: open PR fixing failing test”) run in staging against sandboxed integrations.
- Metrics: task success rate, approval rejection rate, tool error rate, cost per task, latency; regressions block prompt/model changes.
- Traces in Langfuse for every run, linked from the task timeline (admin only).
