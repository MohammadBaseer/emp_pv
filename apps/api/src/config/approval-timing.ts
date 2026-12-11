// How long a request may wait for a person (see jobs/approval-sweep.ts).
export const DAY_MS = 24 * 60 * 60_000;

/** 0 turns a step off. */
export interface ApprovalTiming {
  remindAfterMs: number;
  expireAfterMs: number;
}

export const DEFAULT_APPROVAL_TIMING: ApprovalTiming = { remindAfterMs: 2 * DAY_MS, expireAfterMs: 7 * DAY_MS };

/** When a request made at `createdAt` expires, or null if requests never expire. */
export const expiresAt = (createdAt: Date, timing: Pick<ApprovalTiming, "expireAfterMs">) => (timing.expireAfterMs ? new Date(createdAt.getTime() + timing.expireAfterMs) : null);
