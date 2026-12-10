// Issue #264: the dashboard's notice of a long wait for a usage limit, derived from the run (pure), with a property.
import { describe, expect, test } from "vitest";
import fc from "fast-check";
import type { LimitWaitBasis, TimeZoneName } from "../../src/limitReset.ts";
import type { UiEvent } from "../../src/uiEvents.ts";
import { UNESTABLISHED } from "../../src/ending.ts";
import { LONG_WAIT_MS, longWaitNoticeOf, longWaitScrollKey, scrollsToDashboard } from "./longWait.ts";
import { emptyRun, foldEvent, type RunView } from "./state.ts";

const T = "2026-11-10T01:10:00.000Z";
const FROM = Date.parse(T);
const URL = "https://chatgpt.com/codex/settings/usage";
const fold = (run: RunView, events: readonly UiEvent[]): RunView => events.reduce((r, event) => foldEvent(r, { time: T, event: { _tag: "Notified", event } }), run);
const started = (mode: "implementation" | "refinement"): RunView =>
  foldEvent(emptyRun(1), { time: T, event: { _tag: "Started", task: "t", project: "/p", location: "/p", mode, item: { id: "7", title: "t" } } as never });
const waiting = (basis: LimitWaitBasis, untilMs: number, refusalUrl: string | null = URL): UiEvent => ({ _tag: "UsageLimitWaiting", agent: "codex", purpose: "review", limitType: "codex_usage_limit", basis, fromMs: FROM, untilMs, wait: 3, refusalUrl, refusals: 1, firstRefusalMs: null, latestRefusalMs: null });
// W1-R1-S5-2: the run's end, folded as the server sends it.
const ended = (run: RunView): RunView => foldEvent(run, { time: T, event: { _tag: "Ended", code: 0, ending: UNESTABLISHED } });
const RESET: LimitWaitBasis = { kind: "reset", assumedZone: "UTC" as TimeZoneName };

describe("the notice of a long wait", () => {
  test("a stated reset more than an hour away is announced, with its agent, limit, times, link and the run's mode", () => {
    const run = fold(started("implementation"), [waiting(RESET, FROM + 6 * 86_400_000)]);
    expect(longWaitNoticeOf(run)).toEqual({ agent: "codex", limitType: "codex_usage_limit", fromMs: FROM, untilMs: FROM + 6 * 86_400_000, url: URL, mode: "implementation" });
    expect(longWaitNoticeOf(fold(started("refinement"), [waiting(RESET, FROM + 2 * LONG_WAIT_MS, null)]))?.mode).toBe("refinement");
  });

  test("none for a past reset, no known end, a wait of exactly an hour, or once the wait lifted or was ended", () => {
    const s = started("implementation");
    expect(longWaitNoticeOf(fold(s, [waiting({ kind: "pastReset", namedMs: FROM - 1, assumedZone: null }, FROM + 2 * LONG_WAIT_MS)]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting({ kind: "noKnownEnd", attempt: 1, passed: null }, FROM + 2 * LONG_WAIT_MS)]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + LONG_WAIT_MS)]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + 2 * LONG_WAIT_MS), { _tag: "UsageLimitLifted", agent: "codex", limitType: "codex_usage_limit", waitedMs: 1 }, { _tag: "UsageLimitWaitEnded", wait: 3 }]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + 2 * LONG_WAIT_MS), { _tag: "WaitEndedEarly", wait: 3 }]))).toBe(null);
  });

  // Issue #264 (W2-R3-1): another wait of the run, starting or ending, leaves the long wait's notice.
  test("the notice of a long wait A survives a short wait B's end and an unrelated call start", () => {
    const B: UiEvent = { ...(waiting(RESET, FROM + 120_000) as Extract<UiEvent, { _tag: "UsageLimitWaiting" }>), wait: 4 };
    const s = fold(started("implementation"), [waiting(RESET, FROM + 2 * 86_400_000), B]);
    for (const tail of [[{ _tag: "UsageLimitLifted", agent: "codex", limitType: "codex_usage_limit", waitedMs: 1 }, { _tag: "UsageLimitWaitEnded", wait: 4 }], [{ _tag: "AgentCallStarted", agent: "codex", purpose: "review", callId: "codex-2" }]] as const)
      expect(longWaitNoticeOf(fold(s, tail as unknown as UiEvent[]))?.untilMs).toBe(FROM + 2 * 86_400_000);
  });

  test("the notice disappears when its run ends", () => {
    const run = fold(started("implementation"), [waiting(RESET, FROM + 6 * 86_400_000)]);
    expect(longWaitNoticeOf(run)).not.toBe(null);
    expect(longWaitNoticeOf(ended(run))).toBe(null);
  });

  test("property: a notice exactly where the basis is a reset, the wait lasts more than an hour and the run has not ended", () => {
    const basis = fc.constantFrom<LimitWaitBasis>(RESET, { kind: "reset", assumedZone: null }, { kind: "pastReset", namedMs: 0, assumedZone: null }, { kind: "noKnownEnd", attempt: 2, passed: null });
    fc.assert(
      fc.property(basis, fc.integer({ min: 0, max: 30 * 86_400_000 }), fc.boolean(), (b, length, hasEnded) => {
        const run = fold(started("implementation"), [waiting(b, FROM + length)]);
        const notice = longWaitNoticeOf(hasEnded ? ended(run) : run);
        expect(notice !== null).toBe(b.kind === "reset" && length > LONG_WAIT_MS && !hasEnded);
      }),
      { numRuns: 200 },
    );
  });
});

// Issue #264 (the developer's decision on W1-R1-S5-3 and W2-R1-S12-1): the page scrolls the dashboard to its top once
// per long wait, judged by the shown wait's id.
describe("the dashboard's scroll for a long wait", () => {
  test("scrollsToDashboard is true only for a new key that is not null", () => {
    expect(scrollsToDashboard(null, 3)).toBe(true);
    expect(scrollsToDashboard(2, 3)).toBe(true);
    expect(scrollsToDashboard(3, 3)).toBe(false);
    expect(scrollsToDashboard(3, null)).toBe(false);
    expect(scrollsToDashboard(null, null)).toBe(false);
  });
  test("longWaitScrollKey is the shown long wait's id, null without a notice", () => {
    expect(longWaitScrollKey(fold(started("implementation"), [waiting(RESET, FROM + 6 * 86_400_000)]))).toBe(3);
    expect(longWaitScrollKey(fold(started("implementation"), [waiting(RESET, FROM + 60_000)]))).toBe(null);
    expect(longWaitScrollKey(started("implementation"))).toBe(null);
    expect(longWaitScrollKey(ended(fold(started("implementation"), [waiting(RESET, FROM + 6 * 86_400_000)])))).toBe(null);
  });
});
