// The one list of tools. Which employee gets which tool is decided by each tool's `offer`.
import type { AgentTool } from "./types.js";

// `any` because each tool reads a different value; the registry only passes it back to the same tool.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createToolRegistry(tools: AgentTool<any>[]) {
  const byName = new Map<string, AgentTool>(tools.map((tool) => [tool.definition.name, tool]));
  if (byName.size !== tools.length) throw new Error("Two tools have the same name");
  const all = [...byName.values()];

  return {
    all,
    get: (name: string) => byName.get(name),
    /** Whether this role may approve or reject what the tool asks for. */
    mayDecide(action: string, role: string) {
      const tool = byName.get(action);
      if (!tool || role === "viewer") return false;
      return tool.approver === "member" || role === "admin" || role === "owner";
    },
  };
}
export type ToolRegistry = ReturnType<typeof createToolRegistry>;
