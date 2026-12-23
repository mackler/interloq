/**
 * Issue #292: which execution report gives a step recorded done its test-first record (pure). This run's latest phase
 * with an entry for the step comes first; only where this run has none does the earlier run's latest phase with one,
 * where this run took that run's plan (issue #180) or merged its parked branch (issue #185); only where neither has one
 * is there none.
 */
import type { RunRoot } from "./artifacts.ts";
import { type StepRecord, THIS_RUN } from "./prompts.ts";
import type { StepTestFirst } from "./schema.ts";

/** One execution phase's test-first entries, as its report holds them. */
export type PhaseTestFirst = Readonly<{ phase: number; testFirst: readonly StepTestFirst[] }>;
/** The earlier run's execution reports, newest phase first, and the records directory that holds them. */
export type EarlierReports = Readonly<{ root: RunRoot; phases: readonly PhaseTestFirst[] }>;

/** A step's record: each list searched in the order given (newest phase first), keeping only the step's own entries. */
export const stepRecordOf = (step: string, own: readonly PhaseTestFirst[], earlier: EarlierReports | null): StepRecord | null => {
  const mine = firstWith(step, own);
  if (mine !== null) return { run: THIS_RUN, ...mine };
  const theirs = earlier === null ? null : firstWith(step, earlier.phases);
  return theirs === null || earlier === null ? null : { run: { _tag: "EarlierRun", root: earlier.root }, ...theirs };
};

/** The first phase of a list with an entry for the step, with only the step's entries. */
const firstWith = (step: string, phases: readonly PhaseTestFirst[]): PhaseTestFirst | null => {
  const found = phases.find((p) => p.testFirst.some((e) => e.step === step));
  return found === undefined ? null : { phase: found.phase, testFirst: found.testFirst.filter((e) => e.step === step) };
};
