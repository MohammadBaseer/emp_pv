// Sprints and files on tasks. Only real projects have them.
import { api, ApiError } from "./api";
import type { ID } from "./types";
import { currentProject } from "./workspace";

export interface Sprint { id: ID; name: string; startDay: string; endDay: string }
export interface Attachment { id: ID; name: string; size: number; createdAt: string; readable: boolean }

export const sprintApi = {
  async list(): Promise<Sprint[]> {
    const project = currentProject();
    return project ? (await api<{ data: Sprint[] }>(`/orgs/${project.orgId}/projects/${project.projectId}/sprints`)).data : [];
  },
  async create(sprint: Omit<Sprint, "id">) {
    const { orgId, projectId } = currentProject()!;
    await api(`/orgs/${orgId}/projects/${projectId}/sprints`, "POST", sprint);
  },
  async remove(id: ID) {
    await api(`/orgs/${currentProject()!.orgId}/sprints/${id}`, "DELETE");
  },
};

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const attachments = {
  async list(taskId: ID) {
    return (await api<{ data: Attachment[] }>(`/orgs/${currentProject()!.orgId}/tasks/${taskId}/attachments`)).data;
  },
  async upload(taskId: ID, file: File) {
    if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 5 MB`);
    // The file is the whole body, so this does not go through `api`, which sends JSON.
    const res = await fetch(`/api/v1/orgs/${currentProject()!.orgId}/tasks/${taskId}/attachments?name=${encodeURIComponent(file.name)}`, {
      method: "POST", headers: { "content-type": "application/octet-stream" }, body: file,
    });
    if (res.ok) return;
    const data = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new ApiError(data?.error?.message ?? `The file could not be added (${res.status})`, res.status);
  },
  async remove(id: ID) {
    await api(`/orgs/${currentProject()!.orgId}/attachments/${id}`, "DELETE");
  },
  link: (id: ID) => `/api/v1/orgs/${currentProject()!.orgId}/attachments/${id}`,
};

/** "bug, urgent" as a list, without repeats. */
export const parseLabels = (text: string) => [...new Set(text.split(",").map((l) => l.trim().slice(0, 40)).filter(Boolean))].slice(0, 20);
