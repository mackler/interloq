// Issue #264: the dashboard's notice of a long wait for a usage limit, derived from the run (pure), with a property.
import { describe, expect, test } from "vitest";
import fc from "fast-check";
import type { LimitWaitBasis, TimeZoneName } from "../../src/limitReset.ts";
import type { UiEvent } from "../../src/uiEvents.ts";
import { LONG_WAIT_MS, longWaitNoticeOf } from "./longWait.ts";
import { emptyRun, foldEvent, type RunView } from "./state.ts";

const T = "2026-11-10T01:10:00.000Z";
const FROM = Date.parse(T);
const URL = "https://chatgpt.com/codex/settings/usage";
const fold = (run: RunView, events: readonly UiEvent[]): RunView => events.reduce((r, event) => foldEvent(r, { time: T, event: { _tag: "Notified", event } }), run);
const started = (mode: "implementation" | "refinement"): RunView =>
  foldEvent(emptyRun(1), { time: T, event: { _tag: "Started", task: "t", project: "/p", location: "/p", mode, item: { id: "7", title: "t" } } as never });
const waiting = (basis: LimitWaitBasis, untilMs: number, refusalUrl: string | null = URL): UiEvent => ({ _tag: "UsageLimitWaiting", agent: "codex", purpose: "review", limitType: "codex_usage_limit", basis, fromMs: FROM, untilMs, wait: 3, refusalUrl });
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
    expect(longWaitNoticeOf(fold(s, [waiting({ kind: "noKnownEnd", attempt: 1 }, FROM + 2 * LONG_WAIT_MS)]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + LONG_WAIT_MS)]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + 2 * LONG_WAIT_MS), { _tag: "UsageLimitLifted", agent: "codex", limitType: "codex_usage_limit", waitedMs: 1 }]))).toBe(null);
    expect(longWaitNoticeOf(fold(s, [waiting(RESET, FROM + 2 * LONG_WAIT_MS), { _tag: "WaitEndedEarly", wait: 3 }]))).toBe(null);
  });

  test("property: a notice exactly where the basis is a reset and the wait lasts more than an hour", () => {
    const basis = fc.constantFrom<LimitWaitBasis>(RESET, { kind: "reset", assumedZone: null }, { kind: "pastReset", namedMs: 0, assumedZone: null }, { kind: "noKnownEnd", attempt: 2 });
    fc.assert(
      fc.property(basis, fc.integer({ min: 0, max: 30 * 86_400_000 }), (b, length) => {
        const notice = longWaitNoticeOf(fold(started("implementation"), [waiting(b, FROM + length)]));
        expect(notice !== null).toBe(b.kind === "reset" && length > LONG_WAIT_MS);
      }),
      { numRuns: 200 },
    );
  });
});
