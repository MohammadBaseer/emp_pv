// Real workspaces: the organization, project and employees come from the API.
// The "northstar" project stays the local demo. Everything without an API yet is empty and in memory only.
import { api, ApiError } from "./api";
import { createSeed } from "./seed";
import { actions, appStore, DEMO_PROJECT_ID, showDemo } from "./store";
import type { HireInput } from "./store/actions";
import type { AppState, Autonomy, Employee, ID } from "./types";

export interface Org { id: string; name: string; role: string }
export interface ApiProject { id: string; name: string; key: string }
interface Me { name: string; email: string; organizations: Org[] }
interface ApiEmployee {
  id: string; name: string; title: string; kind: "teammate" | "subagent"; specialty: string | null; currentFocus: string | null;
  managerId: string | null; parentId: string | null; status: "draft" | "pending_approval" | "active" | "paused" | "fired";
  callable: boolean; autonomy: Autonomy; monthlyBudgetCents: number | null; hiredAt: string | null; firedAt: string | null;
}

const COLORS = ["#7C5CFA", "#E0739B", "#3BA4A0", "#E8A33D", "#5B8DEF", "#9B6BDF"];
let current: { orgId: string; projectId: string } | null = null;

export const LAST_PROJECT_KEY = "crew-last-project";
export const canCreateProjects = (org: Org) => org.role === "owner" || org.role === "admin";
export const isDemo = (projectId: string) => projectId === DEMO_PROJECT_ID;

function toEmployee(e: ApiEmployee & { status: Employee["status"] }, index: number): Employee {
  return {
    id: e.id, name: e.name, title: e.title, kind: e.kind, status: e.status, callable: e.callable, autonomy: e.autonomy,
    specialty: e.specialty ?? undefined, managerId: e.managerId ?? undefined, parentId: e.parentId ?? undefined,
    focus: e.currentFocus ?? "", presence: "idle", color: COLORS[index % COLORS.length], jobDescriptionId: "",
    monthlyBudgetCents: e.monthlyBudgetCents ?? 0, spentCents: 0,
    hiredAt: e.hiredAt ? Date.parse(e.hiredAt) : 0, firedAt: e.firedAt ? Date.parse(e.firedAt) : undefined,
    computer: { status: "off", relay: false, log: [] },
  };
}

async function fetchEmployees(orgId: string, projectId: string): Promise<Employee[]> {
  const { data } = await api<{ data: ApiEmployee[] }>(`/orgs/${orgId}/projects/${projectId}/employees`);
  // Drafts and pending hires have no screen yet.
  return data.filter((e): e is ApiEmployee & { status: Employee["status"] } => e.status !== "draft" && e.status !== "pending_approval").map(toEmployee);
}

export async function findWorkspace(): Promise<{ me: Me; projects: (ApiProject & { org: Org })[] }> {
  const me = await api<Me>("/me");
  const lists = await Promise.all(
    me.organizations.map(async (org) => (await api<{ data: ApiProject[] }>(`/orgs/${org.id}/projects`)).data.map((p) => ({ ...p, org }))),
  );
  return { me, projects: lists.flat() };
}

/** A short code from the name, e.g. "Launch" -> LAUN. */
const projectKey = (name: string) => {
  const letters = name.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^[0-9]+/, "").slice(0, 4);
  return letters.length >= 2 ? letters : "PRJ";
};

/** Creates a project; if the key is already used in the organization, tries LAUN2, LAUN3, ... */
export async function createProject(orgId: string, name: string): Promise<ApiProject> {
  const base = projectKey(name);
  for (let n = 1; ; n++) {
    try {
      return await api<ApiProject>(`/orgs/${orgId}/projects`, "POST", { name, key: n === 1 ? base : `${base}${n}` });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 409) || n >= 50) throw error;
    }
  }
}

/** Puts the right data in the store for `projectId`. Returns false if the user has no such project. */
export async function openWorkspace(projectId: string): Promise<boolean> {
  if (isDemo(projectId)) {
    current = null;
    showDemo();
    return true;
  }
  const { me, projects } = await findWorkspace();
  const project = projects.find((p) => p.id === projectId);
  if (!project) return false;
  const employees = await fetchEmployees(project.org.id, project.id);
  const empty: AppState = {
    ...createSeed(Date.now()),
    project: { id: project.id, name: project.name, key: project.key, brief: "", sprint: 1, teamLabel: "Your team", orgName: project.org.name,
      workspaces: me.organizations.map((o) => ({
        id: o.id, name: o.name, canCreate: canCreateProjects(o),
        projects: projects.filter((p) => p.org.id === o.id).map((p) => ({ id: p.id, name: p.name, key: p.key })),
      })) },
    user: { name: me.name, email: me.email },
    employees, jobDescriptions: [], integrations: [], grants: [], memories: [], conversations: [], tasks: [],
    approvals: [], activities: [], feedback: [], knowledge: [], notifications: [], killSwitch: false,
  };
  current = { orgId: project.org.id, projectId: project.id };
  appStore.replace(empty);
  localStorage.setItem(LAST_PROJECT_KEY, project.id);
  return true;
}

async function refresh() {
  if (!current) return;
  const employees = await fetchEmployees(current.orgId, current.projectId);
  appStore.mutate((s) => { s.employees = employees; });
}

/** Runs the API calls, then reloads employees even after a failure so the screen matches the database. */
async function saved(work: (base: string) => Promise<unknown>) {
  try {
    await work(`/orgs/${current!.orgId}/employees`);
  } finally {
    await refresh();
  }
}

type Patch = Parameters<typeof actions.updateEmployee>[1];

// The same operations as the demo actions, saved through the API for real workspaces.
export const team = {
  async hire(input: HireInput): Promise<ID> {
    if (!current) return actions.hireEmployee(input);
    const { orgId, projectId } = current;
    let id = "";
    await saved(async (base) => {
      ({ id } = await api<{ id: string }>(`/orgs/${orgId}/projects/${projectId}/employees`, "POST", {
        name: input.name, title: input.title, managerId: input.managerId ?? null, autonomy: input.autonomy,
        callable: input.callable, monthlyBudgetCents: input.monthlyBudgetCents, currentFocus: input.mission.replace(/\.$/, "").slice(0, 200),
      }));
      await api(`${base}/${id}/submit-for-approval`, "POST");
      await api(`${base}/${id}/hire`, "POST");
    });
    return id;
  },
  async update(id: ID, patch: Patch) {
    if (!current) return actions.updateEmployee(id, patch);
    const { focus, ...rest } = patch;
    const body = { ...rest, ...("managerId" in patch ? { managerId: patch.managerId ?? null } : {}), ...(focus === undefined ? {} : { currentFocus: focus }) };
    await saved((base) => api(`${base}/${id}`, "PATCH", body));
  },
  async pause(id: ID) {
    if (!current) return actions.pauseEmployee(id);
    await saved((base) => api(`${base}/${id}/pause`, "POST"));
  },
  async resume(id: ID) {
    if (!current) return actions.resumeEmployee(id);
    await saved((base) => api(`${base}/${id}/resume`, "POST"));
  },
  async fire(id: ID, reassignTo?: ID) {
    if (!current) return actions.fireEmployee(id, reassignTo);
    await saved((base) => api(`${base}/${id}/fire`, "POST"));
  },
  async rehire(id: ID, managerId?: ID) {
    if (!current) return actions.rehireEmployee(id, managerId);
    await saved(async (base) => {
      await api(`${base}/${id}/rehire`, "POST");
      if (managerId) await api(`${base}/${id}`, "PATCH", { managerId });
    });
  },
};
