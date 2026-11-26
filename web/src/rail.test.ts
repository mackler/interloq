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

// Issue #39 (S10, decision Q2): a Full test suite row that holds counted commands opens and closes like the rail's other
// rows, closed while untouched, its open state the run's shared state; one with no counted command stays plain.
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
  test("with a counted command it is a disclosure, closed while untouched and open when the run's state opens it", () => {
    const run = { ...emptyRun(1), timeline: [suiteEntry([build, counted])] };
    const closed = railView(run, false, false).phases[0].node;
    expect(closed).toMatchObject({ _tag: "Disclosure", scope, open: false });
    expect(railView({ ...run, ui: withFlag(emptyUiState, { scope, open: true }) }, false, false).phases[0].node).toMatchObject({ _tag: "Disclosure", open: true });
    expect(railView({ ...run, ui: withFlag(withFlag(emptyUiState, { scope, open: true }), { scope, open: false }) }, false, false).phases[0].node).toMatchObject({ open: false });
  });
  test("with only uncounted commands it stays plain", () => {
    expect(railView({ ...emptyRun(1), timeline: [suiteEntry([build])] }, false, false).phases[0].node).toBe(PLAIN);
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
  test("property: for any parts and any explicit choice of the scope, the row's open state is that choice", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.array(fc.boolean(), { minLength: 1, maxLength: 4 }), (forecast, open, extra) => {
        const ui = [...extra, open].reduce((u, o) => withFlag(u, { scope, open: o }), emptyUiState);
        const node = railView({ ...emptyRun(1), timeline: [withParts(forecast)], ui }, false, false).phases[0].node;
        expect(node).toMatchObject({ _tag: "Disclosure", open });
      }),
      { numRuns: 100 },
    );
  });
});
