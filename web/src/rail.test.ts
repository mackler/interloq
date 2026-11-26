// Issue #89: a phase's time as the rail shows it. An ended phase's time is computed without the clock, so the rail's
// tick, which runs while any phase is active (issue #50), cannot reach it; a running phase's still advances with it.
import fc from "fast-check";
import { describe, expect, test } from "vitest";
import * as prompts from "../../src/prompts.ts";
import { PLAIN, type PhaseTiming, phaseTiming, railView, soFarText, tookText } from "./rail.ts";
import { emptyRun, type TimelineEntry, type TimelineState } from "./state.ts";
import { elapsedMs } from "./time.ts";
import type { CommandReport } from "../../src/testCounts.ts";
import { emptyUiState, type UiScope, withFlag } from "../../src/uiState.ts";

/** The text the rail shows for a timing at the instant `at`, as TimelineRail.svelte renders it. */
const shown = (timing: PhaseTiming, at: number): string | null =>
  timing._tag === "Ended" ? tookText(timing.phase) : timing._tag === "Running" ? soFarText(timing.phase, at) : null;

const entryOf = (state: TimelineEntry["state"], began: string | null, ended: string | null): TimelineEntry => ({
  phase: { kind: "planning", n: 1 },
  label: "Planning",
  groups: [],
  steps: [],
  state,
  plan: null,
  began,
  ended,
  currentStep: null,
  lastStarted: null,
  acted: [],
  record: null,
  result: null,
  counts: [],
  parts: null,
});

const MIN = Date.parse("2026-01-01T00:00:00.000Z");
const MAX = Date.parse("2027-01-01T00:00:00.000Z");
const iso = fc.integer({ min: MIN, max: MAX }).map((ms) => new Date(ms).toISOString());
const instant = fc.integer({ min: MIN, max: MAX * 2 });
const state = fc.constantFrom<TimelineState>("done", "active", "stopped", "ahead", "notReached");

describe("a phase's time (issue #89)", () => {
  test("property: an ended phase's time is the same at every instant, and is how long it took", () => {
    fc.assert(
      fc.property(state, iso, iso, instant, instant, (st, began, ended, a, b) => {
        const timing = phaseTiming(entryOf(st, began, ended));
        expect(timing._tag).toBe("Ended");
        expect(shown(timing, a)).toBe(shown(timing, b));
        expect(shown(timing, a)).toBe(prompts.phaseTook(elapsedMs(began, Date.parse(ended))));
      }),
      { numRuns: 200 },
    );
  });

  test("a running phase's time advances with the clock", () => {
    const began = "2026-09-29T10:00:00.000Z";
    const timing = phaseTiming(entryOf("active", began, null));
    expect(timing._tag).toBe("Running");
    expect(shown(timing, Date.parse(began) + 660_000)).toBe(prompts.phaseElapsed(660_000));
    expect(shown(timing, Date.parse(began) + 665_000)).toBe(prompts.phaseElapsed(665_000));
  });

  test("a phase not begun, or stopped without an end, has no time", () => {
    expect(phaseTiming(entryOf("ahead", null, null))).toEqual({ _tag: "Untimed" });
    expect(phaseTiming(entryOf("stopped", "2026-09-29T10:00:00.000Z", null))).toEqual({ _tag: "Untimed" });
  });
});

// Issue #162: a Full test suite row has nothing beneath it, so it is plain, whatever its state.
describe("the Full test suite row (issue #162)", () => {
  test("is plain while ahead, running, done and not reached", () => {
    for (const st of ["ahead", "active", "done", "notReached"] as const) {
      const entry: TimelineEntry = { ...entryOf(st, null, null), phase: { kind: "suite", n: 1 }, label: "Full test suite" };
      const run = { ...emptyRun(1), timeline: [entry] };
      expect(railView(run, false, st === "active").phases[0].node).toBe(PLAIN);
    }
  });
});

// Issue #39 (S10): a Full test suite row that holds counted commands opens and closes like the rail's other rows, its
// open state the run's shared state; one with no counted command stays plain. Since issue #261 (S14, the developer's
// decision P1-R2-2 of 9 Nov 2026, superseding issue #39's decision Q2) an untouched row opens itself once the suite
// ended with a counted command, his explicit choice still winning.
describe("the Full test suite row with counts (issue #39)", () => {
  const counted: CommandReport = { _tag: "Counted", name: "npm run test:unit", outcome: "passed", scope: "whole", counts: { passed: 10, failed: 0, skipped: 1 } };
  const build: CommandReport = { _tag: "Uncounted", name: "npm run build", outcome: "passed" };
  const suiteEntry = (counts: readonly CommandReport[]): TimelineEntry => ({
    ...entryOf("done", "2026-11-03T00:00:00.000Z", "2026-11-03T00:10:00.000Z"),
    phase: { kind: "suite", n: 1 },
    label: "Full test suite",
    result: "passed",
    counts,
  });
  const scope: UiScope = { _tag: "RailPhase", phase: "suite-1" };
  test("with a counted command it is a disclosure, open while untouched and closed where the run's state closes it", () => {
    const run = { ...emptyRun(1), timeline: [suiteEntry([build, counted])] };
    expect(railView(run, false, false).phases[0].node).toMatchObject({ _tag: "Disclosure", scope, open: true });
    expect(railView({ ...run, ui: withFlag(emptyUiState, { scope, open: false }) }, false, false).phases[0].node).toMatchObject({ _tag: "Disclosure", open: false });
    expect(railView({ ...run, ui: withFlag(withFlag(emptyUiState, { scope, open: false }), { scope, open: true }) }, false, false).phases[0].node).toMatchObject({ open: true });
  });
  test("with only uncounted commands and no parts it stays plain, and a suite not ended (no counts, no parts) is plain", () => {
    expect(railView({ ...emptyRun(1), timeline: [suiteEntry([build])] }, false, false).phases[0].node).toBe(PLAIN);
    expect(railView({ ...emptyRun(1), timeline: [{ ...suiteEntry([]), state: "active", ended: null, result: null }] }, false, false).phases[0].node).toBe(PLAIN);
  });
  test("property: with a counted command and any explicit choice the open state is that choice, and untouched it is open", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(build, counted), { maxLength: 3 }), fc.option(fc.boolean(), { nil: undefined }), (others, choice) => {
        const ui = choice === undefined ? emptyUiState : withFlag(emptyUiState, { scope, open: choice });
        const node = railView({ ...emptyRun(1), timeline: [suiteEntry([...others, counted])], ui }, false, false).phases[0].node;
        expect(node).toMatchObject({ _tag: "Disclosure", open: choice ?? true });
      }),
      { numRuns: 100 },
    );
  });
});

// Issue #261 (S33): a Full test suite row with parts is a disclosure, open while untouched (open while the suite runs),
// the developer's choice winning; one with neither parts nor counts stays plain.
describe("the Full test suite row with parts (issue #261)", () => {
  const scope: UiScope = { _tag: "RailPhase", phase: "suite-1" };
  const withParts = (forecast: boolean): TimelineEntry => ({
    ...entryOf("active", "2026-11-03T00:00:00.000Z", null),
    phase: { kind: "suite", n: 1 },
    label: "Full test suite",
    parts: { forecast, parts: [{ name: "npm run a", state: { _tag: "Running", startedAt: "2026-11-03T00:00:01.000Z" } }, { name: "npm run b", state: { _tag: "NotStarted" } }] },
  });
  test("with parts it is a disclosure, open while untouched, a forecast included; the developer's closing wins", () => {
    for (const forecast of [false, true]) {
      const run = { ...emptyRun(1), timeline: [withParts(forecast)] };
      expect(railView(run, false, false).phases[0].node).toMatchObject({ _tag: "Disclosure", scope, open: true });
      expect(railView({ ...run, ui: withFlag(emptyUiState, { scope, open: false }) }, false, false).phases[0].node).toMatchObject({ _tag: "Disclosure", open: false });
    }
  });
  test("with neither parts nor counts it is plain", () => {
    expect(railView({ ...emptyRun(1), timeline: [{ ...withParts(false), parts: null }] }, false, false).phases[0].node).toBe(PLAIN);
  });
  const at = fc.integer({ min: 0, max: 1_000_000 }).map((sec) => new Date(Date.parse("2026-11-03T00:00:00.000Z") + sec * 1000).toISOString());
  const arbState: fc.Arbitrary<import("../../src/testCounts.ts").SuitePartState> = fc.oneof(
    fc.constant({ _tag: "NotStarted" as const }),
    at.map((startedAt) => ({ _tag: "Running" as const, startedAt })),
    fc.tuple(fc.option(at, { nil: null }), at, fc.constantFrom("passed" as const, "failed" as const), fc.option(fc.record({ passed: fc.nat(50), failed: fc.nat(50), skipped: fc.nat(50) }), { nil: null })).map(
      ([startedAt, endedAt, outcome, counts]) => ({
        _tag: "Ended" as const,
        startedAt,
        endedAt,
        report: counts === null ? { _tag: "Uncounted" as const, name: "p", outcome } : { _tag: "Counted" as const, name: "p", outcome, scope: "whole" as const, counts },
      }),
    ),
    fc.tuple(at, at).map(([startedAt, endedAt]) => ({ _tag: "Unfinished" as const, startedAt, endedAt })),
    fc.constant({ _tag: "NotRun" as const }),
  );
  const arbParts = fc.uniqueArray(fc.tuple(fc.stringMatching(/^[a-z:]{1,12}$/u), arbState), { minLength: 1, maxLength: 6, selector: ([name]) => name }).map(([first, ...rest]) => [first!, ...rest].map(([name, state]) => ({ name, state })) as [SuitePart, ...SuitePart[]]);
  test("property: for any parts and any explicit choice of the scope, the row's open state is that choice", () => {
    fc.assert(
      fc.property(fc.boolean(), arbParts, fc.boolean(), fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), (forecast, parts, open, extra) => {
        const ui = [...extra, open].reduce((u, o) => withFlag(u, { scope, open: o }), emptyUiState);
        const node = railView({ ...emptyRun(1), timeline: [{ ...withParts(forecast), parts: { forecast, parts } }], ui }, false, false).phases[0].node;
        expect(node).toMatchObject({ _tag: "Disclosure", open });
      }),
      { numRuns: 100 },
    );
  });
});

// Issue #261 (S6): each part's state, its time, and the closed row's summary of the parts.
import { partStateOf, partTiming } from "./rail.ts";
import type { SuitePart, SuitePartState } from "../../src/testCounts.ts";
describe("the parts' states, times and summary (issue #261)", () => {
  const T0 = "2026-11-03T00:00:00.000Z";
  const T1 = "2026-11-03T00:01:05.000Z";
  const report = (outcome: "passed" | "failed"): CommandReport => ({ _tag: "Uncounted", name: "p", outcome });
  const part = (state: SuitePartState): SuitePart => ({ name: "p", state });
  test("partStateOf gives every state, a failed outcome failed, and a forecast expected", () => {
    const cases: [SuitePartState, string][] = [
      [{ _tag: "NotStarted" }, "notStarted"],
      [{ _tag: "Running", startedAt: T0 }, "running"],
      [{ _tag: "Ended", startedAt: T0, endedAt: T1, report: report("passed") }, "passed"],
      [{ _tag: "Ended", startedAt: null, endedAt: T1, report: report("failed") }, "failed"],
      [{ _tag: "Unfinished", startedAt: T0, endedAt: T1 }, "unfinished"],
      [{ _tag: "NotRun" }, "notRun"],
    ];
    for (const [state, expected] of cases) expect(partStateOf(part(state), false)).toBe(expected);
    expect(partStateOf(part({ _tag: "NotStarted" }), true)).toBe("expected");
  });
  const arbIso = fc.integer({ min: 0, max: 10_000_000 }).map((s) => new Date(Date.parse(T0) + s * 1000).toISOString());
  test("property: an ended or unfinished part's time is tookText of its two instants, a running one's measured from its start", () => {
    fc.assert(
      fc.property(arbIso, arbIso, fc.boolean(), (a, b, ended) => {
        const [began, end] = a <= b ? [a, b] : [b, a];
        const state: SuitePartState = ended ? { _tag: "Ended", startedAt: began, endedAt: end, report: report("passed") } : { _tag: "Unfinished", startedAt: began, endedAt: end };
        expect(partTiming(part(state))).toEqual({ _tag: "Ended", phase: { began, ended: end } });
        expect(partTiming(part({ _tag: "Running", startedAt: began }))).toEqual({ _tag: "Running", phase: { began } });
      }),
      { numRuns: 100 },
    );
    expect(partTiming(part({ _tag: "Ended", startedAt: null, endedAt: T1, report: report("passed") }))).toEqual({ _tag: "Untimed" });
  });
  const arbState: fc.Arbitrary<SuitePartState> = fc.constantFrom<SuitePartState>(
    { _tag: "NotStarted" },
    { _tag: "Running", startedAt: T0 },
    { _tag: "Ended", startedAt: T0, endedAt: T1, report: report("passed") },
    { _tag: "Unfinished", startedAt: T0, endedAt: T1 },
    { _tag: "NotRun" },
  );
  test("property: the closed row tallies exactly the ended parts and names exactly the running ones, in order", () => {
    fc.assert(
      fc.property(fc.array(arbState, { minLength: 1, maxLength: 6 }), (states) => {
        const parts = states.map((state, i): SuitePart => ({ name: `npm run p${i}`, state })) as [SuitePart, ...SuitePart[]];
        const entry: TimelineEntry = { ...entryOf("active", T0, null), phase: { kind: "suite", n: 1 }, label: "Full test suite", parts: { forecast: false, parts } };
        const scope: UiScope = { _tag: "RailPhase", phase: "suite-1" };
        const node = railView({ ...emptyRun(1), timeline: [entry], ui: withFlag(emptyUiState, { scope, open: false }) }, false, false).phases[0].node;
        const running = parts.filter((p) => p.state._tag === "Running").map((p) => p.name);
        expect(node).toMatchObject({ _tag: "Disclosure", collapsed: { running: running.length === 0 ? null : running.join("; "), tally: { done: parts.filter((p) => p.state._tag === "Ended").length, total: parts.length } } });
      }),
      { numRuns: 100 },
    );
  });
});
