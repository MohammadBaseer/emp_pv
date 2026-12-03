import type { AppState, Employee, Integration, JobDescription, Task, ToolGrant } from "./types";

export const STATE_VERSION = 1;

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export const INTEGRATIONS: Omit<Integration, "status">[] = [
  { id: "github", name: "GitHub", description: "Repositories, pull requests and issues", tools: [{ name: "list_pull_requests", effect: "read" }, { name: "create_pull_request", effect: "write" }, { name: "merge_pull_request", effect: "destructive" }] },
  { id: "slack", name: "Slack", description: "Read channels and post messages", tools: [{ name: "read_channel", effect: "read" }, { name: "post_message", effect: "write" }] },
  { id: "gmail", name: "Gmail", description: "Read and send email", tools: [{ name: "search_threads", effect: "read" }, { name: "send_email", effect: "write" }] },
  { id: "gcal", name: "Google Calendar", description: "Read and create events", tools: [{ name: "list_events", effect: "read" }, { name: "create_event", effect: "write" }] },
  { id: "notion", name: "Notion", description: "Pages and databases", tools: [{ name: "search_pages", effect: "read" }, { name: "create_page", effect: "write" }] },
  { id: "linear", name: "Linear", description: "Issues, cycles and projects", tools: [{ name: "list_issues", effect: "read" }, { name: "create_issue", effect: "write" }] },
  { id: "figma", name: "Figma", description: "Design files and comments", tools: [{ name: "get_file", effect: "read" }, { name: "post_comment", effect: "write" }] },
  { id: "sentry", name: "Sentry", description: "Errors and performance issues", tools: [{ name: "list_issues", effect: "read" }, { name: "resolve_issue", effect: "write" }] },
  { id: "gdrive", name: "Google Drive", description: "Files and folders", tools: [{ name: "search_files", effect: "read" }, { name: "create_file", effect: "write" }] },
  { id: "vercel", name: "Vercel", description: "Deployments and domains", tools: [{ name: "list_deployments", effect: "read" }, { name: "promote_deployment", effect: "destructive" }] },
];

export const ROLE_TEMPLATES: { id: string; title: string; mission: string; responsibilities: string[]; tools: string[] }[] = [
  { id: "eng-manager", title: "Engineering Manager", mission: "Coordinate the private beta.", responsibilities: ["Coordinate engineering delivery, dependencies and launch readiness.", "Agree priorities with the owner and delegate clear outcomes to the team.", "Escalate blockers early and keep owner updates brief and actionable."], tools: ["slack", "gmail", "gcal", "notion", "linear"] },
  { id: "fullstack", title: "Fullstack Engineer", mission: "Ship the customer portal UI and API.", responsibilities: ["Turn tickets into small, reviewed pull requests.", "Keep the API contract and the UI in sync.", "Write tests for every bug you fix."], tools: ["github", "slack", "linear", "sentry"] },
  { id: "devops", title: "DevOps Engineer", mission: "Keep deployments boring and the platform reliable.", responsibilities: ["Own CI/CD pipelines and preview environments.", "Watch error budgets and alert on regressions.", "Document every runbook you touch."], tools: ["github", "slack", "sentry", "vercel"] },
  { id: "ux", title: "UX Designer", mission: "Make the beta feel simple on day one.", responsibilities: ["Turn feedback into design improvements.", "Keep the design system consistent.", "Review accessibility of every new screen."], tools: ["slack", "notion", "linear", "figma"] },
  { id: "qa", title: "QA Officer", mission: "Catch regressions before customers do.", responsibilities: ["Write and maintain end-to-end test plans.", "Verify fixes against acceptance criteria.", "Report bugs with clear reproduction steps."], tools: ["github", "linear", "sentry"] },
  { id: "support", title: "Customer Support Agent", mission: "Answer customers quickly and accurately.", responsibilities: ["Triage incoming emails within one hour.", "Draft replies grounded in the knowledge base.", "Escalate bugs to engineering with full context."], tools: ["gmail", "notion", "slack"] },
];

export function jdMarkdown(title: string, mission: string, responsibilities: string[]): string {
  return [
    `# ${title}`,
    "",
    "## Mission",
    "",
    mission,
    "",
    "## Responsibilities",
    "",
    ...responsibilities.map((r) => `- ${r}`),
    "",
    "## Boundaries",
    "",
    "- Never send external messages or merge code without an approved request.",
    "- Ask the owner when requirements are unclear.",
  ].join("\n");
}

const COLORS = ["#7C5CFA", "#E0739B", "#3BA4A0", "#E8A33D", "#5B8DEF", "#9B6BDF", "#47A86B", "#D9653B"];

function employee(p: Partial<Employee> & Pick<Employee, "id" | "name" | "title" | "jobDescriptionId">, now: number, i: number): Employee {
  return {
    kind: "teammate",
    status: "active",
    presence: "working",
    callable: true,
    autonomy: "ask_before_external",
    focus: "",
    color: COLORS[i % COLORS.length],
    lastWorkedAt: now - (i + 1) * 3 * MIN,
    monthlyBudgetCents: 20_000,
    spentCents: 2_000 + i * 900,
    hiredAt: now - 20 * DAY,
    computer: { status: "off", relay: false, log: [] },
    ...p,
  };
}

export function createSeed(now: number): AppState {
  const tpl = (id: string) => ROLE_TEMPLATES.find((t) => t.id === id)!;
  const jd = (id: string, roleId: string, versions = 1): JobDescription => {
    const t = tpl(roleId);
    return {
      id,
      title: t.title,
      versions: Array.from({ length: versions }, (_, i) => ({
        version: i + 1,
        content: jdMarkdown(t.title, t.mission, t.responsibilities),
        status: i === versions - 1 ? "approved" : "superseded",
        createdAt: now - (21 - i) * DAY,
        approvedAt: now - (21 - i) * DAY,
        approvedBy: "Alex",
      })),
    };
  };

  const jobDescriptions = [
    jd("jd-manager", "eng-manager"),
    jd("jd-fullstack", "fullstack"),
    jd("jd-devops", "devops"),
    jd("jd-ux", "ux"),
    jd("jd-qa", "qa", 2),
  ];

  const employees: Employee[] = [
    employee({ id: "nadia", name: "Nadia", title: "Engineering Manager", presence: "coordinating", focus: "Coordinating the private beta", jobDescriptionId: "jd-manager" }, now, 0),
    employee({ id: "theo", name: "Theo", title: "Fullstack Engineer", managerId: "nadia", focus: "Building the portal API", jobDescriptionId: "jd-fullstack" }, now, 1),
    employee({ id: "priya", name: "Priya", title: "DevOps Engineer", managerId: "nadia", focus: "Hardening preview deploys", jobDescriptionId: "jd-devops", lastWorkedAt: now - 40 * MIN }, now, 2),
    employee({ id: "jonas", name: "Jonas", title: "UX Designer", managerId: "nadia", focus: "Onboarding flow polish", jobDescriptionId: "jd-ux" }, now, 3),
    ...([
      ["aria", "Aria", "Frontend", "theo"],
      ["bruno", "Bruno", "Backend", "theo"],
      ["cleo", "Cleo", "Delivery", "priya"],
      ["dev", "Dev", "Reliability", "priya"],
      ["esme", "Esme", "Accessibility", "jonas"],
      ["finn", "Finn", "Interaction", "jonas"],
      ["gia", "Gia", "Testing", "theo"],
      ["hugo", "Hugo", "Monitoring", "priya"],
    ] as const).map(([id, name, specialty, parentId], i) =>
      employee({ id, name, title: `${specialty} specialist`, specialty, parentId, kind: "subagent", callable: false, presence: i % 3 === 2 ? "idle" : "working", jobDescriptionId: `jd-sub-${id}`, monthlyBudgetCents: 5_000, spentCents: 300 + i * 120 }, now, i + 4),
    ),
    employee({ id: "quinn", name: "Quinn", title: "QA Officer", status: "fired", presence: "idle", callable: false, firedAt: now - 2 * DAY, focus: "", jobDescriptionId: "jd-qa", lastWorkedAt: now - 2 * DAY }, now, 7),
  ];

  for (const e of employees.filter((x) => x.kind === "subagent")) {
    jobDescriptions.push({
      id: e.jobDescriptionId,
      title: e.title,
      versions: [{ version: 1, content: jdMarkdown(e.title, `Support ${employees.find((p) => p.id === e.parentId)?.name} with ${e.specialty?.toLowerCase()} work.`, [`Handle ${e.specialty?.toLowerCase()} subtasks delegated by your lead.`, "Report results with links to your changes."]), status: "approved", createdAt: now - 20 * DAY, approvedAt: now - 20 * DAY, approvedBy: "Alex" }],
    });
  }

  const connected = new Set(["github", "slack", "gmail", "gcal", "notion", "linear", "figma", "sentry", "gdrive", "vercel"]);
  const integrations: Integration[] = INTEGRATIONS.map((i) => ({ ...i, status: connected.has(i.id) ? "connected" : "disconnected" }));

  const grantMap: Record<string, string[]> = {
    nadia: tpl("eng-manager").tools,
    theo: tpl("fullstack").tools,
    priya: tpl("devops").tools,
    jonas: tpl("ux").tools,
    quinn: tpl("qa").tools,
    aria: ["github"], bruno: ["github"], gia: ["github"], cleo: ["vercel"], dev: ["sentry"], hugo: ["sentry"], esme: ["figma"], finn: ["figma"],
  };
  const grants: ToolGrant[] = [];
  for (const [employeeId, ids] of Object.entries(grantMap)) {
    for (const integrationId of ids) grants.push({ employeeId, integrationId, enabled: true, approval: "writes" });
  }

  const tasks: Task[] = [
    { title: "Portal API: add OAuth login", status: "in_progress", priority: "high", assigneeId: "theo", due: 3 },
    { title: "Preview deploys for every pull request", status: "todo", priority: "medium", assigneeId: "priya", due: 5 },
    { title: "Redesign empty states in onboarding", status: "needs_review", priority: "medium", assigneeId: "jonas", due: 1 },
    { title: "Weekly beta status update", status: "done", priority: "low", assigneeId: "nadia", due: -1 },
    { title: "Investigate 500s on /invoices", status: "backlog", priority: "urgent", assigneeId: undefined, due: 2 },
    { title: "Accessibility audit of settings page", status: "backlog", priority: "low", assigneeId: "jonas", due: 9 },
  ].map((t, i) => ({
    id: `task-${i + 1}`,
    number: i + 1,
    title: t.title,
    description: `${t.title}. Acceptance criteria are in the project brief.`,
    status: t.status as Task["status"],
    priority: t.priority as Task["priority"],
    assigneeId: t.assigneeId,
    dueAt: now + t.due * DAY,
    createdAt: now - (6 - i) * DAY,
    source: "manual" as const,
    runs: t.status === "done" || t.status === "needs_review"
      ? [{ id: `run-seed-${i}`, status: "succeeded" as const, startedAt: now - 2 * HOUR, finishedAt: now - HOUR, costCents: 42, steps: [
          { id: `s${i}a`, type: "plan" as const, label: "Planned 3 steps", at: now - 2 * HOUR },
          { id: `s${i}b`, type: "tool_call" as const, label: "Read context from Linear", at: now - 2 * HOUR + 5 * MIN },
          { id: `s${i}c`, type: "result" as const, label: "Delivered result for review", at: now - HOUR },
        ] }]
      : [],
    comments: [],
    order: i,
  }));

  return {
    version: STATE_VERSION,
    project: { id: "northstar", name: "Northstar", key: "NS", sprint: 3, teamLabel: "Your engineering team", brief: "# Northstar private beta\n\nShip a customer portal where SMB clients can see invoices, pay online and talk to support.\n\n## Goals\n\n- Private beta with 20 customers by the end of sprint 4\n- Under 1% error rate on the portal API\n- Onboarding completed in under 5 minutes" },
    user: { name: "Alex", email: "alex@example.com" },
    employees,
    jobDescriptions,
    integrations,
    grants,
    memories: [
      { id: "mem-1", employeeId: "nadia", content: "Alex prefers short status updates with a bullet list of blockers first.", type: "preference", pinned: true, source: "conversation", createdAt: now - 6 * DAY },
      { id: "mem-2", employeeId: "nadia", content: "Joined the Northstar team as Engineering Manager after Alex approved job description version 1.", type: "event", pinned: false, source: "system", createdAt: now - 20 * DAY },
      { id: "mem-3", employeeId: "theo", content: "The portal API uses cursor pagination; never return more than 100 rows.", type: "fact", pinned: false, source: "task", createdAt: now - 4 * DAY },
      { id: "mem-4", employeeId: "quinn", content: "Joined the Northstar team as QA Officer after Alex approved job description version 2.", type: "event", pinned: false, source: "system", createdAt: now - 18 * DAY, editedAt: now - 16 * DAY },
    ],
    conversations: [
      { id: "conv-1", type: "call", participantIds: ["nadia", "theo"], startedAt: now - DAY, endedAt: now - DAY + 12 * MIN, archived: false, ticketIds: ["task-1"], messages: [
        { id: "m1", sender: "nadia", content: "Hey Alex! How is it going?", at: now - DAY, kind: "text" },
        { id: "m2", sender: "user", content: "Good, thanks. Can you put Theo on the call, please?", at: now - DAY + MIN, kind: "text" },
        { id: "m3", sender: "nadia", content: "Sure thing, on it.", at: now - DAY + MIN, kind: "text" },
        { id: "m4", sender: "theo", content: "Hey Alex, Theo here. Ready to help with the portal UI and API, what do you need?", at: now - DAY + 2 * MIN, kind: "text" },
      ] },
      { id: "conv-2", type: "chat", participantIds: ["nadia"], startedAt: now - 3 * DAY, archived: false, ticketIds: [], messages: [
        { id: "m5", sender: "user", content: "How is the beta going?", at: now - 3 * DAY, kind: "text" },
        { id: "m6", sender: "nadia", content: "On track. Two blockers: OAuth scopes review and the flaky invoice test.", at: now - 3 * DAY + MIN, kind: "text" },
      ] },
    ],
    tasks,
    approvals: [],
    activities: [
      { id: "act-1", employeeId: "nadia", summary: "Posted the weekly beta status to #eng", integrationId: "slack", at: now - 26 * HOUR, rollback: "available" },
      { id: "act-2", employeeId: "theo", summary: "Opened pull request #128 \"Add OAuth callback\"", integrationId: "github", at: now - 5 * HOUR, rollback: "available" },
      { id: "act-3", employeeId: "jonas", summary: "Commented on the onboarding Figma file", integrationId: "figma", at: now - 3 * HOUR, rollback: "none" },
    ],
    feedback: [
      { id: "fb-1", source: "email", author: "maria@acme.test", body: "The invoice page takes forever to load on my phone.", sentiment: "negative", status: "new", at: now - 8 * HOUR },
      { id: "fb-2", source: "slack", author: "Sam (Sales)", body: "Customers love the new payment confirmation screen!", sentiment: "positive", status: "new", at: now - 30 * HOUR },
      { id: "fb-3", source: "form", author: "anonymous", body: "Please add a dark mode.", sentiment: "neutral", status: "new", at: now - 50 * HOUR },
    ],
    knowledge: [
      { id: "kb-1", kind: "upload", name: "API style guide.pdf", status: "ready", sizeKb: 412, addedAt: now - 10 * DAY },
      { id: "kb-2", kind: "url", name: "https://docs.example.com/portal", status: "ready", sizeKb: 96, addedAt: now - 9 * DAY },
    ],
    notifications: [],
    killSwitch: false,
  };
}
