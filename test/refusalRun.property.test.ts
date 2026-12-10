// Issue #264: the runs of refusals refusalRunAfter builds partition a call's refusals into maximal blocks of the same
// limit, each run's count and times its block's.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { UsageLimited } from "../src/errors.ts";
import { calendarDateOf, clockTimeOf, type LimitReset, type TimeZoneName } from "../src/limitReset.ts";
import { Result } from "effect";
import { type RefusalRun, refusalRunAfter, sameLimit } from "../src/refusalRun.ts";
import type { ConversationEntry } from "../src/services.ts";

// W2-R1-S4-1: every reset variant, each built afresh from a small pool of values, so that equal resets are separate
// objects and resets differing in exactly one field occur.
const ZONES = ["UTC", "America/New_York"] as TimeZoneName[];
const clock = fc.tuple(fc.constantFrom(9, 10), fc.constantFrom(3, 30), fc.constantFrom<"am" | "pm">("am", "pm")).map(([h, m, p]) => {
  const t = clockTimeOf(h, m, p);
  assert.ok(Result.isSuccess(t));
  return t.success;
});
const date = fc.tuple(fc.constantFrom(2026, 2027), fc.constantFrom(11, 12), fc.constantFrom(1, 11)).map(([y, mo, d]) => {
  const c = calendarDateOf(y, mo, d);
  assert.ok(Result.isSuccess(c));
  return c.success;
});
const reset: fc.Arbitrary<LimitReset> = fc.oneof(
  fc.constant(null).map((): LimitReset => ({ kind: "unknown" })),
  fc.constantFrom(1000, 2000).map((atMs): LimitReset => ({ kind: "instant", atMs })),
  fc.tuple(clock, fc.constantFrom(...ZONES)).map(([time, zone]): LimitReset => ({ kind: "timeOfDay", at: { time, zone } })),
  fc.tuple(fc.option(date, { nil: null }), clock, fc.constantFrom(...ZONES)).map(([d, time, zone]): LimitReset => ({ kind: "localTime", at: { date: d, time, zone } })),
);
const refusal = fc.record({
  agent: fc.constantFrom("claude" as const, "codex" as const),
  limitType: fc.constantFrom<string | null>(null, "five_hour", "codex_usage_limit"),
  reset,
  message: fc.string({ maxLength: 8 }),
  gap: fc.nat({ max: 600_000 }),
});
/** The test's own comparison of two resets, field by field over the variants; neither JSON nor sameReset. */
const equalResets = (a: LimitReset, b: LimitReset): boolean => {
  if (a.kind === "unknown" || b.kind === "unknown") return a.kind === b.kind;
  if (a.kind === "instant" || b.kind === "instant") return a.kind === "instant" && b.kind === "instant" && a.atMs === b.atMs;
  if (a.kind !== b.kind) return false;
  const sameClock = a.at.zone === b.at.zone && a.at.time.hour === b.at.time.hour && a.at.time.minute === b.at.time.minute;
  if (a.kind === "timeOfDay" || b.kind === "timeOfDay") return sameClock;
  const [x, y] = [a.at.date, b.at.date];
  return sameClock && (x === null || y === null ? x === y : x.year === y.year && x.month === y.month && x.day === y.day);
};
type Keyed = { agent: string; limitType: string | null; reset: LimitReset };
const sameKey = (a: Keyed, b: Keyed): boolean => a.agent === b.agent && a.limitType === b.limitType && equalResets(a.reset, b.reset);

test("the runs partition the refusals into maximal blocks of the same limit", () => {
  fc.assert(
    fc.property(fc.array(refusal, { maxLength: 12 }), (refusals) => {
      let at = 0;
      let run: RefusalRun | null = null;
      const runs: RefusalRun[] = [];
      const times: number[] = [];
      for (const r of refusals) {
        at += r.gap;
        times.push(at);
        const error = new UsageLimited({ agent: r.agent, message: r.message, reset: r.reset, limitType: r.limitType });
        if (run !== null) assert.equal(sameLimit(run, error), sameKey(run, r));
        const next = refusalRunAfter(run, error, at);
        // W4-R2-1: a continued run keeps its aggregate entry; a run's first refusal has none.
        assert.equal(next.entry, next.count === 1 ? null : run!.entry);
        if (next.count === 1 && run !== null) runs.push(run);
        // The aggregate's key the store would hand out at the run's second refusal.
        run = next.count === 2 ? { ...next, entry: at as ConversationEntry } : next;
      }
      if (run !== null) runs.push(run);
      // The reference: maximal blocks of equal keys.
      const blocks: { key: Keyed; first: number; latest: number; count: number }[] = [];
      refusals.forEach((r, i) => {
        const last = blocks.at(-1);
        const t = times[i] ?? 0;
        if (last !== undefined && sameKey(last.key, r)) blocks[blocks.length - 1] = { ...last, latest: t, count: last.count + 1 };
        else blocks.push({ key: r, first: t, latest: t, count: 1 });
      });
      assert.equal(runs.length, blocks.length);
      runs.forEach((x, i) => {
        const b = blocks[i]!;
        assert.ok(sameKey(x, b.key), `run ${i} is not its block's limit`);
        assert.deepEqual([x.firstMs, x.latestMs, x.count], [b.first, b.latest, b.count]);
      });
    }),
    { numRuns: 300 },
  );
});

test("a continued run keeps its aggregate entry; a new run has none", () => {
  const error = new UsageLimited({ agent: "codex", message: "m", reset: { kind: "unknown" }, limitType: "codex_quota" });
  const first = refusalRunAfter(null, error, 0);
  assert.equal(first.entry, null);
  const second = refusalRunAfter({ ...first, entry: 7 as ConversationEntry }, error, 5);
  assert.equal(second.entry, 7);
  assert.equal(second.count, 2);
  const other = refusalRunAfter(second, new UsageLimited({ agent: "claude", message: "m", reset: { kind: "unknown" }, limitType: "codex_quota" }), 9);
  assert.deepEqual([other.count, other.entry], [1, null]);
});
