// The progress rail as a tree that collapses (issue #63): which of its nodes are open, and what a collapsed node carries
// of what it hides. Pure; the component renders it and sends the user's toggles as the run's shared state.
import { phaseElapsed, phaseTook, planStepLabel, stageHeading } from "../../src/prompts.ts";
import { elapsedMs } from "./time.ts";
import type { SuitePart } from "../../src/testCounts.ts";
import { choiceOf, type UiScope } from "../../src/uiState.ts";
import { bandKey, currentIndex, currentPlanStep, currentStepIndex, type planStepState, type RunView, type StepState, type ShownStage, type TimelineEntry, type TimelineStep } from "./state.ts";

/** The condition of a branch in one word, from the steps it hides: none started, some, or all finished. */
export type Condition = "notStarted" | "partial" | "completed";
/** The steps complete of the steps a branch hides; a branch without steps has none. */
export type StepTally = Readonly<{ done: number; total: number }>;
/** What a collapsed row carries: the label of the step that runs inside it, its condition and its tally. */
export type Collapsed = Readonly<{ running: string | null; condition: Condition | null; tally: StepTally | null }>;
/** A row with nothing beneath it (issue #110): its mark, its label and its time, and no control. */
export type Plain = Readonly<{ _tag: "Plain" }>;
/**
 * A row with something beneath it, whose mark is its disclosure control (issue #110): whether it is open, and whether it is
 * held open because something inside needs the user.
 */
export type Disclosure = Readonly<{ _tag: "Disclosure"; scope: UiScope; open: boolean; held: boolean; collapsed: Collapsed }>;
/** A node of the rail: a plain row, or a disclosure; a row without children cannot carry an open state. */
export type NodeView = Plain | Disclosure;
export const PLAIN: Plain = { _tag: "Plain" };
/**
 * What a disclosure row shows (issue #115): closed and openable, open, or held open while something inside needs the user.
 * Derived from `open` and `held` alone, of which `held` implies `open`, so the three are every reachable combination.
 */
export type DisclosureState = "closed" | "open" | "held";
export const disclosureStateOf = (node: Disclosure): DisclosureState => (node.held ? "held" : node.open ? "open" : "closed");
/** A phase of the rail with its node and its branches' nodes, keyed `step:<kind>` or `stage:<key>`. */
export type RailPhase = Readonly<{ entry: TimelineEntry; node: NodeView; branches: ReadonlyMap<string, NodeView> }>;
export type RailView = Readonly<{ phases: readonly RailPhase[] }>;

/** Whether a phase has something to disclose: its cycles, its steps, or its plan. */
export const phaseHasChildren = (entry: TimelineEntry): boolean =>
  entry.groups.length > 0 || entry.steps.length > 0 || entry.plan !== null || entry.parts !== null || entry.counts.some((c) => c._tag === "Counted");
/**
 * A phase's automatic opening: once begun, except a Full test suite, which opens itself where it has parts (issue #261),
 * its forecast included, or once it ended with a counted command (the developer's decision P1-R2-2 of 9 Nov 2026,
 * superseding issue #39's decision Q2): the counts reach the entry only through SuiteCounted, told at the suite's end.
 */
const phaseOpensItself = (entry: TimelineEntry): boolean =>
  entry.phase.kind === "suite" ? entry.parts !== null || entry.counts.some((c) => c._tag === "Counted") : entry.began !== null;
/** Whether a step of Gather Requirements has something to disclose: its cycles. */
export const stepHasChildren = (step: TimelineStep): boolean => step.groups.length > 0;
/** Whether a stage of the plan has something to disclose: its steps. */
export const stageHasChildren = (stage: ShownStage): boolean => stage.steps.length > 0;
/** A phase that has ended (issue #89): its time is fixed by its two instants alone. */
export type EndedPhase = Readonly<{ began: string; ended: string }>;
/** A phase that runs (issue #89): its time is measured against the clock. */
export type RunningPhase = Readonly<{ began: string }>;
/** What a phase's row shows as its time: an ended phase's, a running phase's, or none (not begun, or stopped without an end). */
export type PhaseTiming = Readonly<{ _tag: "Ended"; phase: EndedPhase }> | Readonly<{ _tag: "Running"; phase: RunningPhase }> | Readonly<{ _tag: "Untimed" }>;
const UNTIMED: PhaseTiming = { _tag: "Untimed" };
/** The one place a phase's timing is decided, with no clock: the rail's tick reaches only the `Running` text. */
export const phaseTiming = (entry: TimelineEntry): PhaseTiming =>
  entry.began === null ? UNTIMED : entry.ended !== null ? { _tag: "Ended", phase: { began: entry.began, ended: entry.ended } } : entry.state === "active" ? { _tag: "Running", phase: { began: entry.began } } : UNTIMED;
/** How long an ended phase took ("took m:ss"): it takes no clock, so the rail's tick cannot reach it. */
export const tookText = (phase: EndedPhase): string => phaseTook(elapsedMs(phase.began, Date.parse(phase.ended)));
/** How long a running phase has run at the instant `at` ("m:ss so far"). */
export const soFarText = (phase: RunningPhase, at: number): string => phaseElapsed(elapsedMs(phase.began, at));
// The rail's marks: text glyphs, not an icon set (docs/ui-review.md). Ahead and not reached are hollow, not reached muted
// by a translucent color (never an opacity; issue #109); skipped is a dash: the phase ended without needing the step.
/** The mark of a phase and of a step of Gather Requirements, by its state. */
export const MARK = { done: "✓", active: "●", stopped: "■", ahead: "○", notReached: "○", skipped: "–" } as const satisfies Record<StepState, string>;
/** The mark of a step of the plan, by its state. */
export const STEP_MARK = { done: "✓", current: "●", unfinished: "◐", pending: "○" } as const satisfies Record<ReturnType<typeof planStepState>, string>;
type StageMark = (typeof STEP_MARK)["pending" | "unfinished" | "done"];
/** A stage's leading glyph (issue #114), in its steps' vocabulary: not begun, begun and not finished, done. */
const STAGE_GLYPH: Record<Condition, StageMark> = { notStarted: STEP_MARK.pending, partial: STEP_MARK.unfinished, completed: STEP_MARK.done };
export const stageGlyph = (condition: Condition): StageMark => STAGE_GLYPH[condition];

/** The condition of `total` steps of which `started` began and `finished` ended; null without steps. */
export const conditionOf = (started: number, finished: number, total: number): Condition | null =>
  total === 0 ? null : started === 0 ? "notStarted" : finished === total ? "completed" : "partial";

/** Steps counted as begun and as finished, with their total: the one source of a branch's condition and tally. */
type Count = Readonly<{ started: number; finished: number; total: number }>;
const NONE: Count = { started: 0, finished: 0, total: 0 };
const add = (a: Count, b: Count): Count => ({ started: a.started + b.started, finished: a.finished + b.finished, total: a.total + b.total });
const collapsedOf = (count: Count, running: string | null): Collapsed => ({
  running,
  condition: conditionOf(count.started, count.finished, count.total),
  tally: count.total === 0 ? null : { done: count.finished, total: count.total },
});
/** Issue #261: the state a suite's part is shown in: expected (a forecast), or its own state with an ended part's outcome. */
export type PartState = "expected" | "notStarted" | "running" | "passed" | "failed" | "unfinished" | "notRun";
export const partStateOf = (part: SuitePart, forecast: boolean): PartState => {
  if (forecast) return "expected";
  switch (part.state._tag) {
    case "NotStarted":
      return "notStarted";
    case "Running":
      return "running";
    case "Ended":
      return part.state.report.outcome === "passed" ? "passed" : "failed";
    case "Unfinished":
      return "unfinished";
    case "NotRun":
      return "notRun";
  }
};
/** Issue #261: a part's mark by its state, in the glyphs of the phases and the plan's steps; ✕ a failure, as the live panel's. */
export const PART_MARK = {
  expected: STEP_MARK.pending,
  notStarted: STEP_MARK.pending,
  running: STEP_MARK.current,
  passed: STEP_MARK.done,
  failed: "✕",
  unfinished: STEP_MARK.unfinished,
  notRun: MARK.notReached,
} as const satisfies Record<PartState, string>;
/** Issue #261: a part's time: running from its start, or the time between its start and its end; none where its start is unknown. */
export const partTiming = (part: SuitePart): PhaseTiming => {
  const s = part.state;
  if (s._tag === "Running") return { _tag: "Running", phase: { began: s.startedAt } };
  if ((s._tag === "Ended" || s._tag === "Unfinished") && s.startedAt !== null) return { _tag: "Ended", phase: { began: s.startedAt, ended: s.endedAt } };
  return { _tag: "Untimed" };
};
/** Issue #261: a suite's parts counted for its closed row: a part begun once started, finished once ended. */
const partsCount = (parts: readonly SuitePart[]): Count =>
  parts.reduce((c, p) => add(c, { started: p.state._tag === "NotStarted" || p.state._tag === "NotRun" ? 0 : 1, finished: p.state._tag === "Ended" ? 1 : 0, total: 1 }), NONE);
/** Issue #261: the names of a suite's running parts, as its closed row carries them; null where none runs. */
const runningParts = (parts: readonly SuitePart[]): string | null => {
  const names = parts.filter((p) => p.state._tag === "Running").map((p) => p.name);
  return names.length === 0 ? null : names.join("; ");
};
/** A stage's plan steps: a step started, done or left unfinished has begun; a done one has finished. */
const stageCount = (stage: ShownStage): Count =>
  stage.steps.reduce((c, x) => add(c, { started: x.status === "pending" ? 0 : 1, finished: x.status === "done" ? 1 : 0, total: 1 }), NONE);
/** The condition of a stage's steps; null for a stage without steps. */
export const stageCondition = (stage: ShownStage): Condition | null => {
  const c = stageCount(stage);
  return conditionOf(c.started, c.finished, c.total);
};
/** Gather Requirements' steps: begun unless ahead or not reached; a skipped step is left out of the count. */
const gatherCount = (steps: readonly TimelineStep[]): Count =>
  steps.reduce((c, st) => (st.state === "skipped" ? c : add(c, { started: st.state === "ahead" || st.state === "notReached" ? 0 : 1, finished: st.state === "done" ? 1 : 0, total: 1 })), NONE);

/** A node: the user's choice where he made one, else the run's automatic opening; held open whatever he chose. */
const nodeOf = (run: RunView, scope: UiScope, auto: boolean, held: boolean, collapsed: Collapsed): Disclosure => {
  const choice = choiceOf(run.ui, scope);
  return { _tag: "Disclosure", scope, open: held || (choice === "untouched" ? auto : choice === "open"), held, collapsed };
};

/**
 * The index of the entry that needs the user: the one the run is in while a prompt waits; after a halt, the stopped one, or
 * the one the run was in when no phase was active (a halt while the question after an execution call waited; W1-R1-1).
 */
const needingIndex = (run: RunView): number => {
  if (run.pending !== null) return currentIndex(run.timeline);
  // Issue #44: a halt holds its phase open, whatever its exit code was taken from before.
  if (run.ended?.ending._tag !== "Halted") return -1;
  const stopped = run.timeline.findIndex((e) => e.state === "stopped");
  return stopped >= 0 ? stopped : currentIndex(run.timeline);
};
/** The step of the plan the run is at in an entry: the current one, else the last reported running unless it is done. */
const stepAt = (entry: TimelineEntry): string | null => {
  if (entry.currentStep !== null) return entry.currentStep;
  const last = entry.lastStarted;
  if (last === null) return null;
  const step = (entry.plan?.stages ?? []).flatMap((st) => st.steps).find((x) => x.id === last);
  return step === undefined || step.status === "done" ? null : last;
};

/** The rail of a run: `executing`, an execution call runs; `busy`, an agent call runs. */
export const railView = (run: RunView, executing: boolean, busy: boolean): RailView => {
  const needing = needingIndex(run);
  return {
    phases: run.timeline.map((entry, index): RailPhase => {
      const phase = bandKey(entry.phase);
      const needs = index === needing;
      const current = busy ? currentPlanStep(entry, executing) : null;
      const at = needs ? stepAt(entry) : null;
      const stages = entry.plan?.stages ?? [];
      const runningIn = (stage: ShownStage) => stage.steps.find((x) => x.id === current);
      const stageNodes = stages.map((stage): readonly [string, NodeView] => {
        const step = runningIn(stage);
        const auto = stage.steps.some((x) => entry.acted.includes(x.id));
        const held = at !== null && stage.steps.some((x) => x.id === at);
        if (!stageHasChildren(stage)) return [`stage:${stage.key}`, PLAIN];
        return [`stage:${stage.key}`, nodeOf(run, { _tag: "RailBranch", phase, branch: `stage:${stage.key}` }, auto, held, collapsedOf(stageCount(stage), step === undefined ? null : planStepLabel(step.number, step.label)))];
      });
      const heldStep = needs ? currentStepIndex(entry.steps) : -1;
      const stepNodes = entry.steps.map((st, i): readonly [string, NodeView] => {
        if (!stepHasChildren(st)) return [`step:${st.kind}`, PLAIN];
        const auto = st.state !== "ahead" && st.state !== "notReached" && st.state !== "skipped";
        return [`step:${st.kind}`, nodeOf(run, { _tag: "RailBranch", phase, branch: `step:${st.kind}` }, auto, i === heldStep, collapsedOf(NONE, null))];
      });
      const runningStage = stages.find((stage) => runningIn(stage) !== undefined);
      const runningStep = runningStage === undefined ? undefined : runningIn(runningStage);
      const activeStep = busy ? entry.steps.find((st) => st.state === "active") : undefined;
      const running =
        runningStage !== undefined && runningStep !== undefined
          ? `${stageHeading(runningStage.number, runningStage.title)} — ${planStepLabel(runningStep.number, runningStep.label)}`
          : activeStep !== undefined
            ? activeStep.label
            : entry.parts !== null && !entry.parts.forecast
              ? runningParts(entry.parts.parts)
              : null;
      const count =
        stages.length > 0 ? stages.map(stageCount).reduce(add, NONE) : entry.parts !== null ? partsCount(entry.parts.parts) : gatherCount(entry.steps);
      return {
        entry,
        node: phaseHasChildren(entry) ? nodeOf(run, { _tag: "RailPhase", phase }, phaseOpensItself(entry), needs, collapsedOf(count, running)) : PLAIN,
        branches: new Map([...stepNodes, ...stageNodes]),
      };
    }),
  };
};
