# 02 — Product Overview & Business Functionality

## 1. What kind of platform is this?

Based on screenshots 2–9, the reference is an **“AI team” workspace**: a human owner (in the demo, “Aemal”) runs a **project** staffed by **AI employees** organised like a real team — a manager, individual contributors, and specialist **subagents** underneath them. The owner talks to the team (voice first, text second), the team works inside the company’s real tools through **MCP**, each employee has a **job description**, **long-term memory**, **chat history**, and its own **virtual computer**, and the work is tracked on a **Kanban** board and **team calendar**.

The product metaphor is deliberately **HR-like**: you *hire* (approve a job description), *fire*, *rehire*, give *job descriptions*, check *last worked*, and talk to people on *calls*. That metaphor is the product’s main differentiator versus generic “agent builders”: non-technical managers already know how to manage a team.

Screenshot 1 (DATEV agent, same author) adds a back-office automation flavour: agents operating legacy web apps, with an **activity log and rollback**.

## 2. Positioning statement (🔵 proposed)

> *For small and mid-sized companies that need more output than headcount allows, the platform lets you assemble a team of AI employees with clear roles, real tool access and persistent memory, and manage them the way you manage people: brief them, talk to them, review their work, approve what matters.*

## 3. Target users & personas (🔵)

| Persona | Goal | Key screens |
|---|---|---|
| **Owner / Founder** (the “Aemal” in the demo) | Delegate outcomes, stay in control, keep costs predictable | Your team, Calls, Approvals, Dashboard |
| **Team lead / Ops manager** | Configure roles, tools, workflows; review quality | AI employees, Job descriptions, Tools, Workflows |
| **Human team member** | Collaborate with AI teammates, hand off tickets | Kanban, Chat, Feedback |
| **Org admin / IT** | Security, SSO, billing, audit | Settings, Audit log, Usage |

## 4. Core value loops

1. **Brief → Work → Review loop.** Owner gives a goal by voice/chat or a ticket → manager agent plans & delegates → ICs and subagents execute in tools/computers → results land on the Kanban + activity feed → owner reviews/approves → feedback becomes memory.
2. **Learning loop.** Every interaction can produce *memories* (preferences, facts) that the owner can see, edit, and delete (screenshot 4). The team gets better at *your* way of working.
3. **Trust loop.** Granular tool permissions (screenshot 6), approvals before risky actions, an activity log, and rollback (screenshot 1) let owners raise autonomy gradually.

## 5. Business model (🔵)

| Plan | Who | Included |
|---|---|---|
| Starter | Solo founder | 1 project, up to 3 AI employees, text chat, 5 integrations, monthly AI credit allowance |
| Team | SMB | Unlimited projects, 15 employees, voice calls, virtual computers (metered hours), workflows, approvals |
| Business | Larger orgs | SSO/SAML, audit export, data residency, custom models/BYO keys, priority support |

Revenue = **seat-style fee per AI employee** + **usage credits** (LLM tokens, voice minutes, computer hours) with hard budget caps. Usage-based components are essential because AI cost scales with activity, not seats.

## 6. Key business capabilities

| Capability | Business outcome |
|---|---|
| AI employee hiring from role templates | Fast time-to-value (minutes, not weeks) |
| Voice calls with the team | Low-friction delegation; feels like managing people |
| Manager → IC → subagent hierarchy | Complex work broken down automatically |
| Tools via MCP with per-employee grants | Real work in real systems, with least privilege |
| Virtual computers | Automate apps that have no API (e.g. DATEV-style portals) |
| Kanban + calendar | Visibility; works alongside human teammates |
| Memory with human curation | Personalisation without black-box behaviour |
| Approvals, audit log, rollback | Safe to deploy in a real company |
| Usage & budget controls | Predictable spend |

## 7. Differentiators to preserve from the reference

- Human, **team-shaped UI** (org chart, “Call” buttons, waveforms) rather than node-graph builders.
- **Transparency of memory** (“Review, edit or remove any note”).
- **Fresh-start archive** of chats separate from long-term memory.
- **Per-employee computer** with visible desktop.

## 8. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Agents take harmful/irreversible actions | Permission scopes, approval policies, dry-run/preview, compensating-action rollback, kill switch |
| Unpredictable cost | Per-org/employee budgets, model routing, caching, hard stops |
| Hallucinated “done” | Verifiable outputs (links to PRs/tickets/docs), self-check step, human review states |
| Prompt injection from tool data | Treat tool output as data, policy checks on every action, scoped credentials |
| Voice latency | Realtime speech pipeline, streaming, short manager turns |
| Integration breadth | Lean on MCP ecosystem rather than writing every connector |
