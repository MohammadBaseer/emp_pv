// What each outside service offers, in one place (docs/architecture/integration-hub.md). The hub reads this to decide what
// an employee may do; the service modules do the work. A capability is one thing a tool can do:
//   read         allowed at level "read" and "write"
//   write        needs level "write", and is always a request that a person approves
//   destructive  needs level "write", is approved by an admin, and can be switched off for a project
import type { schema } from "@uswah/db";

export type Provider = (typeof schema.integrationProviders)[number];
export type CapabilityClass = "read" | "write" | "destructive";
export type Level = "read" | "write";

export interface Capability {
  id: string;
  label: string;
  class: CapabilityClass;
}

export interface ProviderInfo {
  id: Provider;
  name: string;
  /** How an admin connects it. */
  connect: "oauth" | "token" | "app";
  /** The limits a grant may set, shown in the access matrix. */
  scopeFields: { key: string; label: string }[];
  /** False until the service module is built; the catalog still lists it so the page can show "coming soon". */
  available: boolean;
  capabilities: Capability[];
}

const c = (id: string, label: string, kind: CapabilityClass): Capability => ({ id, label, class: kind });

export const catalog: ProviderInfo[] = [
  {
    id: "gmail", name: "Gmail", connect: "oauth", available: true,
    scopeFields: [{ key: "gmailQuery", label: "Gmail search the employee may read" }],
    capabilities: [
      c("gmail.read", "Read and search email", "read"), c("gmail.send", "Send, reply and forward email", "write"), c("gmail.draft", "Create and edit drafts", "write"),
      c("gmail.organize", "Labels, archive and read state", "write"), c("gmail.delete", "Delete email or drafts", "destructive"),
    ],
  },
  {
    id: "calendar", name: "Google Calendar", connect: "oauth", available: true,
    scopeFields: [],
    capabilities: [c("calendar.read", "Read events and availability", "read"), c("calendar.write", "Create and edit events, invite people", "write"), c("calendar.delete", "Delete events", "destructive")],
  },
  {
    id: "drive", name: "Google Drive", connect: "oauth", available: true,
    scopeFields: [{ key: "driveFolder", label: "Drive folder" }],
    capabilities: [c("drive.read", "List, search and read files", "read"), c("drive.write", "Upload, create folders, rename, move and copy", "write"), c("drive.share", "Share files and change permissions", "destructive"), c("drive.delete", "Delete files", "destructive")],
  },
  {
    id: "sheets", name: "Google Sheets", connect: "oauth", available: false,
    scopeFields: [],
    capabilities: [c("sheets.read", "Read spreadsheets", "read"), c("sheets.write", "Create spreadsheets, edit cells, rows and worksheets", "write"), c("sheets.delete", "Delete rows, columns and worksheets", "destructive")],
  },
  {
    id: "github", name: "GitHub", connect: "app", available: true,
    scopeFields: [{ key: "repositories", label: "Repositories" }],
    capabilities: [
      c("code.read", "Read repositories, files, issues and pull requests", "read"), c("ci.read", "Read Actions workflows and results", "read"),
      c("code.write", "Create branches, edit files, commit, open pull requests, comment, manage issues", "write"), c("ci.trigger", "Trigger authorized workflows", "write"),
      c("code.merge", "Merge pull requests", "destructive"), c("repo.admin", "Create or delete repositories, manage collaborators and releases", "destructive"),
    ],
  },
  {
    id: "gitlab", name: "GitLab", connect: "oauth", available: false,
    scopeFields: [{ key: "projects", label: "Projects" }],
    capabilities: [
      c("code.read", "Read projects, files, issues and merge requests", "read"), c("ci.read", "Read pipelines, logs and deployments", "read"),
      c("code.write", "Create branches, commit, open merge requests, comment, manage issues", "write"), c("ci.trigger", "Trigger pipelines", "write"),
      c("code.merge", "Merge merge requests", "destructive"), c("repo.admin", "Manage members and releases", "destructive"),
    ],
  },
  {
    id: "linear", name: "Linear", connect: "oauth", available: true,
    scopeFields: [{ key: "teams", label: "Teams" }],
    capabilities: [
      c("issues.read", "List and search teams, projects and issues", "read"), c("issues.write", "Create and edit issues, projects, labels, cycles and milestones; comment", "write"), c("issues.delete", "Delete issues", "destructive"),
    ],
  },
  {
    id: "slack", name: "Slack", connect: "oauth", available: true,
    scopeFields: [{ key: "channels", label: "Channels" }],
    capabilities: [c("slack.read", "Read messages of allowed channels", "read"), c("slack.post", "Draft and post messages", "write")],
  },
  {
    id: "notion", name: "Notion", connect: "oauth", available: true,
    scopeFields: [{ key: "items", label: "Pages and databases" }],
    capabilities: [c("notion.read", "Read pages and databases", "read"), c("notion.write", "Create and edit pages", "write")],
  },
  {
    id: "facebook", name: "Facebook Pages", connect: "oauth", available: false,
    scopeFields: [{ key: "pages", label: "Pages" }],
    capabilities: [c("pages.read", "Read Page information, comments and insights", "read"), c("pages.write", "Create, schedule and edit posts, reply to comments", "write"), c("pages.delete", "Delete posts", "destructive")],
  },
  {
    id: "instagram", name: "Instagram", connect: "oauth", available: false,
    scopeFields: [{ key: "accounts", label: "Professional accounts" }],
    capabilities: [c("ig.read", "Read account information, comments, mentions and insights", "read"), c("ig.write", "Publish and schedule posts, Reels and carousels, reply to comments", "write"), c("ig.delete", "Delete content", "destructive")],
  },
];

export const providerInfo = (id: string) => catalog.find((p) => p.id === id);

/** The capabilities an employee with this level may use. Writes and destructive ones are still approved by a person. */
export function allowedCapabilities(provider: Provider, level: Level | undefined, switchedOff: string[] = []): Capability[] {
  const info = providerInfo(provider);
  if (!info || !level) return [];
  return info.capabilities.filter((cap) => (cap.class === "read" ? true : level === "write" && !(cap.class === "destructive" && switchedOff.includes(cap.id))));
}

/** Who must approve a request that uses this capability. */
export const approverFor = (cap: Capability): "member" | "admin" => (cap.class === "destructive" ? "admin" : "member");
