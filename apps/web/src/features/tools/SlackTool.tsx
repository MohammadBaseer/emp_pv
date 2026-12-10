"use client";

import { FaSlack } from "react-icons/fa";
import { SlackAccess } from "./SlackAccess";
import { useSlack, type SlackChannel } from "./useSlack";
import { WorkspaceTool } from "./WorkspaceTool";

/** The project's Slack: connected once, the channels employees may use, and who may read or draft messages. */
export function SlackTool() {
  const slack = useSlack();
  return (
    <WorkspaceTool<SlackChannel>
      id="slack" name="Slack" look={{ icon: FaSlack, color: "#611F69" }}
      about="Read channels and draft messages. Nothing is posted until a person approves it."
      tool={slack} account={slack.connection?.teamName ?? ""}
      secret={{
        field: "token", label: "Bot User OAuth Token", placeholder: "xoxb-…",
        steps: [
          "Create an app at api.slack.com/apps and add the bot permissions chat:write, channels:read, groups:read, channels:history and groups:history.",
          "Install it to your workspace, then copy the Bot User OAuth Token (it starts with xoxb-).",
          "Invite the app to each channel you want to use: type /invite and the app's name there.",
        ],
      }}
      items={{
        path: "channels", heading: "Channels employees may use", loading: "Loading channels…",
        none: "The Slack app cannot see any channel yet. Invite it to a channel with /invite, then come back.",
        save: "Save channels", saved: "Channels saved", change: "Change channels",
        chosen: slack.connection?.channels ?? [], key: (c) => c.name, checkboxLabel: (c) => `#${c.name}`,
        show: (c) => <><strong>#{c.name}</strong> {c.private && <span className="badge">Private</span>}</>,
      }}
      person={(e) => <SlackAccess employee={e} slack={slack} />}
      disconnectWarning="Uswah forgets the token and every employee loses access. Messages already posted stay in Slack."
    />
  );
}
