/**
 * Issue #268 (requirements, decision Q1): which step a Codex turn refused for a full context window takes. Pure.
 */

/** A step of the escalation: a new thread, one more new thread with the same request, a stage part's shorter request, the fallback reviewer, or a halt. */
export type ContextFullStep = "newThread" | "anotherThread" | "shorterRequest" | "fallback" | "halt";

/**
 * What the step depends on: whether the refused turn's thread held earlier turns; how many first-turn refusals of a
 * full window this logical turn already took; whether the part has a shorter request (a code review's stage part
 * alone); whether a fallback reviewer is configured.
 */
export type ContextFullFacts = Readonly<{ heldEarlier: boolean; firstRefusals: number; shortenable: boolean; fallback: boolean }>;

/**
 * A refusal on a thread that held earlier turns takes the remedy Codex names, a new thread, and counts nothing. The
 * first-turn refusals of one logical turn take, in order, the steps this part has: one more new thread with the same
 * request; a stage part's shorter request; the fallback reviewer; then a halt. At most three first-turn refusals
 * precede the halt.
 */
export const contextFullStep = (facts: ContextFullFacts): ContextFullStep => {
  if (facts.heldEarlier) return "newThread";
  const steps: readonly ContextFullStep[] = ["anotherThread", ...(facts.shortenable ? ["shorterRequest" as const] : []), ...(facts.fallback ? ["fallback" as const] : [])];
  return steps[facts.firstRefusals] ?? "halt";
};
