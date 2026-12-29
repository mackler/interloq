// The calls the records guard covers (pure; issue #265): each read-only or in-place call of Claude Code whose request
// must leave the run's guarded records unchanged, so that a halt of the guard names the call that was guarded.
import type { ClaudeAgent } from "./agents.ts";
import type { PlanningCapability, PlanningPurpose } from "./services.ts";

/**
 * The guarded calls: the context call of a question, a work response with its repair turns, the amendment of an
 * execution's report, a correction made in place, a call that drafts or revises the amendment of a rule (code review 2
 * of issue #296, W2-R3-3-1), and a Claude Code reviewer's review turn. A decision's analysis runs
 * with the capability `records` and has no records guard.
 */
export const GUARDED_CALLS = ["context", "workResponse", "recordsAmendment", "inPlaceCorrection", "amendment", "reviewTurn"] as const;
export type GuardedCall = (typeof GUARDED_CALLS)[number];

/** The agent whose request a guarded call is: a review turn is the Claude Code reviewer's, every other the implementer's. */
export const agentOfGuardedCall = (call: GuardedCall): ClaudeAgent => {
  switch (call) {
    case "reviewTurn":
      return "claudeReviewer";
    case "context":
    case "workResponse":
    case "recordsAmendment":
    case "inPlaceCorrection":
    case "amendment":
      return "claude";
  }
};

/** The guarded call of a planning call, from its purpose and its capability. */
export const guardedCallOf = (purpose: PlanningPurpose, capability: Exclude<PlanningCapability, "records">): GuardedCall =>
  purpose === "context" ? "context" : capability === "inPlace" ? "inPlaceCorrection" : capability === "readRules" ? "amendment" : "workResponse";
