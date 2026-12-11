// What every tool an AI employee can use must provide. Runs, the worker and approvals only know this
// shape, so a new tool is one new module and one line in app.ts.
import { schema, withOrg } from "@uswah/db";
import type { PgQueryResultHKT } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { Tool, ToolCall } from "../config/llm.js";

export type Tx = Parameters<Parameters<typeof withOrg<PgQueryResultHKT, Record<string, unknown>, void>>[2]>[0];
export type Approval = typeof schema.approvals.$inferSelect;
export type Payload = Approval["payload"];
/** What a tool needs to remember between starting a run and finishing it. Saved with the run: no secrets. */
export type Settings = Record<string, string>;

/** Why an approval cannot be carried out. Nothing has changed. */
export interface Refusal {
  status: number;
  code: string;
  message: string;
}

/** Work outside Uswah. It runs after the decision is saved, because it cannot be rolled back. */
export interface ExternalAction {
  /** Starts the error codes: `<service>_failed` and `<service>_unsure`. */
  service: string;
  /** Added to the message when it may or may not have happened. */
  unsureHint: string;
  /** Returns a link to what was created. Throws ActionError. */
  run(): Promise<string>;
}

export class ActionError extends Error {
  constructor(
    message: string,
    /** True when the action may have happened, so it must not be repeated. */
    readonly unsure = false,
  ) {
    super(message);
  }
}

/**
 * A model's call never changes anything by itself: it becomes a request, which a person decides unless
 * `unasked` and the employee's autonomy level allow saving it.
 * `Value` is what was read from the model.
 */
export interface AgentTool<Value = unknown> {
  /** What the model is told. `definition.name` is also the stored approval action. */
  definition: Tool;
  /** The field of the decision body that replaces what was proposed, and its rules. Not for a tool that never asks for approval. */
  edit?: { field: keyof Payload; schema: z.ZodType };
  /** The lowest role that may approve or reject what this tool asks for. */
  approver: "member" | "admin";
  /** The request is extra to the task, so a run that asks without answering is asked again for its answer. */
  extra?: boolean;
  /**
   * Only for changes inside Uswah: employees above "Suggest only" have them saved without asking.
   * "trusted_input": not when the run was given content from outside, which could steer what is saved.
   * Without this a person always decides.
   */
  unasked?: "always" | "trusted_input";
  /**
   * Whether this run gets the tool; undefined when it does not. `trusted` is what people wrote for this run (the task,
   * its comments, notes, documents and the job description), as opposed to what the model or a web page produced.
   */
  offer(tx: Tx, who: { orgId: string; employeeId: string }, trusted: string): Promise<{ settings: Settings; instruction: string } | undefined>;
  /** False when the settings give information only, so the model is not given the function. */
  callable?(settings: Settings): boolean;
  /** Information for the prompt, fetched just before the model is called. */
  context?(settings: Settings, who: { orgId: string; employeeId: string }): Promise<string | undefined>;
  /** Functions that only read. Their answers go back to the model during the same run. */
  lookups?: {
    definitions: Tool[];
    /** Puts each file it hands to the model into `seen`, by path. */
    run(call: ToolCall, settings: Settings, who: { orgId: string; employeeId: string }, seen: Map<string, string>): Promise<string>;
  };
  /** Checks a proposal against what was read, before it is stored. A `problem` goes back to the model. */
  prepare?(value: Value, settings: Settings, who: { orgId: string; employeeId: string }, seen: Map<string, string>): Promise<{ value: Value } | { problem: string }>;
  /** Reads the model's calls. Its output is not trusted. */
  read(calls: ToolCall[]): Value | undefined;
  /** The request to store for a person to decide. */
  request(value: Value, settings: Settings): { summary: string; payload: Payload } | undefined;
  /** What is stored when a person edits the proposal. */
  edited(payload: Payload, edit: unknown): Payload;
  /** Called inside the decision's transaction. Internal changes happen here; outside work is returned. */
  approve(tx: Tx, context: { approval: Approval; payload: Payload; userId: string | null }): Promise<Refusal | ExternalAction | undefined>;
}
