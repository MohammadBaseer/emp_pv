export { grantsFor } from "@/lib/selectors";
export { OPEN_STATUSES as OPEN } from "@/lib/store/actions";

export const AUTONOMY_LABEL = {
  suggest: "Suggest only",
  ask_before_external: "Ask before external actions",
  act_and_report: "Act and report",
} as const;

export const AUTONOMY_HELP = {
  suggest: "Drafts every action and waits for you to approve it.",
  ask_before_external: "Works on its own inside the platform; asks before writing to your apps.",
  act_and_report: "Acts in your apps and reports back. Destructive actions still need approval.",
} as const;
