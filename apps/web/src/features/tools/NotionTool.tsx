"use client";

import { SiNotion } from "react-icons/si";
import { NotionAccess } from "./NotionAccess";
import { useNotion, type NotionItem } from "./useNotion";
import { WorkspaceTool } from "./WorkspaceTool";

/** The project's Notion: connected once, the pages and databases employees may use, and who may read them or draft new pages. */
export function NotionTool() {
  const notion = useNotion();
  const botName = notion.connection?.botName;
  return (
    <WorkspaceTool<NotionItem>
      id="notion" name="Notion" look={{ icon: SiNotion, color: "var(--text-strong)" }}
      about="Read the pages you choose and draft new ones. Nothing is created until a person approves it."
      tool={notion} account={notion.connection?.workspaceName ?? ""} owner={botName ? `integration ${botName}` : undefined}
      secret={{
        field: "token", label: "Integration token", placeholder: "ntn_…",
        steps: [
          "In Notion, open Settings, then Connections, and create an internal integration. Copy its token.",
          "Share each page or database you want to use with the integration (… menu, then Connections).",
          "Paste the token here (it starts with ntn_), then choose the pages employees may use.",
        ],
      }}
      items={{
        path: "items", heading: "Pages and databases employees may use", loading: "Loading pages and databases…",
        none: "The integration cannot see any page yet. In Notion, open a page, choose the … menu, then Connections, and add the integration; then come back.",
        save: "Save pages", saved: "Pages saved", change: "Change pages",
        chosen: notion.connection?.items ?? [], key: (i) => i.title, checkboxLabel: (i) => i.title,
        show: (i) => <><strong>{i.title}</strong> <span className="badge">{i.kind === "database" ? "Database" : "Page"}</span></>,
      }}
      person={(e) => <NotionAccess employee={e} notion={notion} />}
      disconnectWarning="Uswah forgets the token and every employee loses access. Pages already created stay in Notion."
    />
  );
}
