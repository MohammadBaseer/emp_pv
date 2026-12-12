// Team notes (given to every employee of the project) and the lessons an employee may learn from corrections. Real workspaces only.
import { api } from "./api";
import { currentProject } from "./workspace";

export interface TeamNote { id: string; content: string; type: string; pinned: boolean; source: string; createdAt: string; editedAt: string | null }
export interface Lesson { id: string; cause: "edited" | "rejected"; content: string; createdAt: string; approvalId: string }

const org = () => currentProject()!.orgId;

export const teamMemory = {
  async list(): Promise<TeamNote[]> {
    const project = currentProject();
    if (!project) return [];
    return (await api<{ data: TeamNote[] }>(`/orgs/${project.orgId}/projects/${project.projectId}/team-memories`)).data;
  },
  async add(content: string) {
    const { orgId, projectId } = currentProject()!;
    await api(`/orgs/${orgId}/projects/${projectId}/team-memories`, "POST", { content, type: "preference" });
  },
  async update(id: string, change: { content?: string; pinned?: boolean }) {
    await api(`/orgs/${org()}/memories/${id}`, "PATCH", change);
  },
  async remove(id: string) {
    await api(`/orgs/${org()}/memories/${id}`, "DELETE");
  },
  async lessons(employeeId: string): Promise<Lesson[]> {
    const project = currentProject();
    if (!project) return [];
    return (await api<{ data: Lesson[] }>(`/orgs/${project.orgId}/employees/${employeeId}/memory-suggestions`)).data;
  },
  async accept(id: string, scope: "employee" | "team", content: string) {
    await api(`/orgs/${org()}/memory-suggestions/${id}/accept`, "POST", { scope, content });
  },
  async dismiss(id: string) {
    await api(`/orgs/${org()}/memory-suggestions/${id}/dismiss`, "POST");
  },
};
