"use client";

import { SiGitlab } from "react-icons/si";
import { GitLabAccess } from "./GitLabAccess";
import { useGitLab, type GitLabProject } from "./useGitLab";
import { WorkspaceTool } from "./WorkspaceTool";

/** The project's GitLab: connected once, the GitLab projects employees may use, and who may read them or draft issues. */
export function GitLabTool() {
  const gitlab = useGitLab();
  const userName = gitlab.connection?.userName;
  return (
    <WorkspaceTool<GitLabProject>
      id="gitlab" name="GitLab" look={{ icon: SiGitlab, color: "#FC6D26" }}
      about="Read code, issues and merge requests, and draft issues. Nothing is created until a person approves it."
      tool={gitlab} account={gitlab.connection?.accountName ?? ""} owner={userName ? `token of ${userName}` : undefined}
      secret={{
        field: "token", label: "Access token", placeholder: "glpat-…",
        steps: [
          "On gitlab.com, open your avatar, then Edit profile, then Access tokens. A project or group access token also works.",
          "Create a token with the api scope. With only read_api, employees can read but no issue can be created.",
          "Copy the token (it starts with glpat-) and paste it here. Then choose the projects employees may use.",
        ],
      }}
      items={{
        path: "projects", heading: "Projects employees may use", loading: "Loading projects…",
        none: "This token cannot see any project yet.",
        save: "Save projects", saved: "Projects saved", change: "Change projects",
        chosen: gitlab.connection?.projects ?? [], key: (p) => p.path, checkboxLabel: (p) => p.path,
        show: (p) => <strong>{p.path}</strong>,
      }}
      person={(e) => <GitLabAccess employee={e} gitlab={gitlab} />}
      disconnectWarning="Uswah forgets the token and every employee loses access. Issues already created stay on GitLab."
    />
  );
}
