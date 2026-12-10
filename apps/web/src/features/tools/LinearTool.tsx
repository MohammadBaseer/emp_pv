"use client";

import { SiLinear } from "react-icons/si";
import { LinearAccess } from "./LinearAccess";
import { useLinear, type LinearTeam } from "./useLinear";
import { WorkspaceTool } from "./WorkspaceTool";

/** The project's Linear: connected once, the teams employees may use, and who may read issues or draft them. */
export function LinearTool() {
  const linear = useLinear();
  const userName = linear.connection?.userName;
  return (
    <WorkspaceTool<LinearTeam>
      id="linear" name="Linear" look={{ icon: SiLinear, color: "#5E6AD2" }}
      about="Read open issues and draft new ones. Nothing is created until a person approves it."
      tool={linear} account={linear.connection?.workspaceName ?? ""} owner={userName ? `key of ${userName}` : undefined}
      secret={{
        field: "key", label: "Personal API key", placeholder: "lin_api_…",
        steps: [
          "In Linear, open Settings, then Security & access, and create a personal API key. Issues are created as the person who owns the key, so a shared account for Uswah is best.",
          "Copy the key (it starts with lin_api_) and paste it here.",
          "Then choose the teams employees may use.",
        ],
      }}
      items={{
        path: "teams", heading: "Teams employees may use", loading: "Loading teams…",
        none: "This key cannot see any team yet. Ask a Linear admin to add you to a team, then come back.",
        save: "Save teams", saved: "Teams saved", change: "Change teams",
        chosen: linear.connection?.teams ?? [], key: (t) => t.key, checkboxLabel: (t) => t.key,
        show: (t) => <><strong>{t.key}</strong> {t.name}</>,
      }}
      person={(e) => <LinearAccess employee={e} linear={linear} />}
      disconnectWarning="Uswah forgets the key and every employee loses access. Issues already created stay in Linear."
    />
  );
}
