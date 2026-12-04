import { describe, expect, it } from "vitest";
import { createToolRegistry } from "../src/tools/registry.js";
import { subtasksTool } from "../src/tools/subtasks.js";
import type { AgentTool } from "../src/tools/types.js";

const outside: AgentTool = { ...subtasksTool, definition: { ...subtasksTool.definition, name: "outside" }, approver: "admin" };
const registry = createToolRegistry([subtasksTool, outside]);

describe("tool registry", () => {
  it("refuses two tools with one name", () => {
    expect(() => createToolRegistry([subtasksTool, subtasksTool])).toThrow("same name");
  });

  it("lets members decide inside work, but never viewers", () => {
    expect(registry.mayDecide("propose_subtasks", "member")).toBe(true);
    expect(registry.mayDecide("propose_subtasks", "viewer")).toBe(false);
  });

  it("leaves outside actions to admins and owners", () => {
    expect(["viewer", "member", "admin", "owner"].map((role) => registry.mayDecide("outside", role))).toEqual([false, false, true, true]);
  });

  it("allows nothing for an unknown tool", () => {
    expect(registry.mayDecide("gone", "owner")).toBe(false);
  });
});
