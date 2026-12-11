// The feedback inbox and the team calendar. In a real project they are on the server; the demo keeps its own.
import { api } from "./api";
import { appStore, actions } from "./store";
import type { FeedbackItem, ID } from "./types";
import { currentProject, reloadTasks } from "./workspace";

interface ApiFeedback { id: string; source: FeedbackItem["source"]; author: string; body: string; sentiment: FeedbackItem["sentiment"]; status: FeedbackItem["status"]; taskId: string | null; createdAt: string }
const toItem = (f: ApiFeedback): FeedbackItem => ({ id: f.id, source: f.source, author: f.author, body: f.body, sentiment: f.sentiment, status: f.status, taskId: f.taskId ?? undefined, at: Date.parse(f.createdAt) });
export type NewFeedback = Pick<FeedbackItem, "source" | "author" | "body" | "sentiment">;

export const feedbackInbox = {
  async load() {
    const project = currentProject();
    if (!project) return;
    const { data } = await api<{ data: ApiFeedback[] }>(`/orgs/${project.orgId}/projects/${project.projectId}/feedback`);
    // The person may have switched projects meanwhile.
    if (currentProject()?.projectId === project.projectId) appStore.mutate((s) => { s.feedback = data.map(toItem); });
  },
  async add(item: NewFeedback) {
    const { orgId, projectId } = currentProject()!;
    await api(`/orgs/${orgId}/projects/${projectId}/feedback`, "POST", item);
    await feedbackInbox.load();
  },
  async convert(id: ID, assigneeId?: ID) {
    const project = currentProject();
    if (!project) { actions.convertFeedback(id, assigneeId); return; }
    await api(`/orgs/${project.orgId}/feedback/${id}/convert`, "POST", { assigneeEmployeeId: assigneeId });
    await Promise.all([feedbackInbox.load(), reloadTasks()]);
  },
  async dismiss(id: ID) {
    const project = currentProject();
    if (!project) { actions.dismissFeedback(id); return; }
    await api(`/orgs/${project.orgId}/feedback/${id}/dismiss`, "POST");
    await feedbackInbox.load();
  },
};

export interface CalendarData {
  events: { id: string; title: string; day: string; synced?: boolean }[];
  /** Google Calendar for this project: connected on Integration Tools, and whether the viewer may use it (admin or owner). */
  google?: { connected: boolean; canUse: boolean; canSee: boolean };
  scheduled: { ruleId: string; title: string; at: string; assigneeEmployeeId: string | null }[];
}
/** What is in the project's Google Calendar for the days on screen: read only, one entry for each day an event touches. */
export interface GoogleEvents {
  connected: boolean;
  events: { id: string; title: string; day: string }[];
  more?: boolean;
  /** Google could not be read; the team calendar goes on without these events. */
  error?: string;
}
export const teamCalendar = {
  async loadGoogle(from: string, to: string): Promise<GoogleEvents | undefined> {
    const project = currentProject();
    return project && api<GoogleEvents>(`/orgs/${project.orgId}/projects/${project.projectId}/calendar/google?from=${from}&to=${to}`);
  },
  async load(from: string, to: string): Promise<CalendarData | undefined> {
    const project = currentProject();
    return project && api<CalendarData>(`/orgs/${project.orgId}/projects/${project.projectId}/calendar?from=${from}&to=${to}`);
  },
  /** `google`: also make it in the project's Google Calendar. The answer says whether that worked. */
  async add(title: string, day: string, google = false) {
    const { orgId, projectId } = currentProject()!;
    return api<{ synced: boolean; googleError?: string }>(`/orgs/${orgId}/projects/${projectId}/calendar-events`, "POST", google ? { title, day, google } : { title, day });
  },
  /** `keepInGoogle`: delete it here only. The answer may carry a notice, when the event stays in Google Calendar. */
  async remove(id: string, keepInGoogle = false) {
    return api<{ notice?: string } | undefined>(`/orgs/${currentProject()!.orgId}/calendar-events/${id}${keepInGoogle ? "?keepInGoogle=1" : ""}`, "DELETE");
  },
};
