export { grantsFor } from "@/lib/selectors";
export { OPEN_STATUSES as OPEN } from "@/lib/store/actions";

export const AUTONOMY_LABEL = {
  suggest: "Suggest only",
  ask_before_external: "Ask before external actions",
  act_and_report: "Act and report",
} as const;

export const AUTONOMY_HELP = {
  suggest: "Asks you before anything is saved or sent: subtasks, memory notes and GitHub.",
  ask_before_external: "Saves subtasks and memory notes on its own; asks before writing to your apps.",
  act_and_report: "Same as above for now: it still asks before writing to your apps.",
} as const;
