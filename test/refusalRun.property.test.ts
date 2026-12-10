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

// W1-R2-S20-1: resets as plain fields, built into a LimitReset afresh each time, so that two equal resets are two
// objects, and a pair differs in exactly one field where it differs.
type ResetFields =
  | Readonly<{ kind: "instant"; atMs: number }>
  | Readonly<{ kind: "timeOfDay"; zone: TimeZoneName; hour: number; minute: number }>
  | Readonly<{ kind: "localTime"; zone: TimeZoneName; hour: number; minute: number; date: Readonly<{ year: number; month: number; day: number }> | null }>;
const clockOf = (hour: number, minute: number) => {
  const t = clockTimeOf(hour % 12 === 0 ? 12 : hour % 12, minute, hour < 12 ? "am" : "pm");
  assert.ok(Result.isSuccess(t));
  return t.success;
};
const resetOf = (f: ResetFields): LimitReset => {
  switch (f.kind) {
    case "instant":
      return { kind: "instant", atMs: f.atMs };
    case "timeOfDay":
      return { kind: "timeOfDay", at: { time: clockOf(f.hour, f.minute), zone: f.zone } };
    case "localTime": {
      const d = f.date === null ? null : calendarDateOf(f.date.year, f.date.month, f.date.day);
      assert.ok(d === null || Result.isSuccess(d));
      return { kind: "localTime", at: { date: d === null ? null : d.success, time: clockOf(f.hour, f.minute), zone: f.zone } };
    }
  }
};
/** The fields a pair may differ in, per variant; `date` adds or removes a date, the others change one value. */
const FIELDS = {
  instant: ["atMs"],
  timeOfDay: ["zone", "hour", "minute"],
  localTime: ["zone", "hour", "minute", "date", "year", "month", "day"],
} as const;
type Field = (typeof FIELDS)[keyof typeof FIELDS][number];
/** The fields changed in exactly the one named field, every date kept valid (days 1 to 28, months 1 to 12). */
const changed = (f: ResetFields, field: Field): ResetFields => {
  const other = (zone: TimeZoneName): TimeZoneName => (zone === ZONES[0] ? ZONES[1]! : ZONES[0]!);
  switch (f.kind) {
    case "instant":
      return { ...f, atMs: f.atMs + 1 };
    case "timeOfDay":
      return field === "zone" ? { ...f, zone: other(f.zone) } : field === "hour" ? { ...f, hour: (f.hour + 1) % 24 } : { ...f, minute: (f.minute + 1) % 60 };
    case "localTime": {
      const date = f.date ?? { year: 2026, month: 11, day: 11 };
      switch (field) {
        case "zone":
          return { ...f, zone: other(f.zone) };
        case "hour":
          return { ...f, hour: (f.hour + 1) % 24 };
        case "minute":
          return { ...f, minute: (f.minute + 1) % 60 };
        case "date":
          return { ...f, date: f.date === null ? date : null };
        case "year":
          return { ...f, date: { ...date, year: date.year + 1 } };
        case "month":
          return { ...f, date: { ...date, month: (date.month % 12) + 1 } };
        default:
          return { ...f, date: { ...date, day: (date.day % 28) + 1 } };
      }
    }
  }
};
const dateFields = fc.record({ year: fc.integer({ min: 0, max: 9999 }), month: fc.integer({ min: 1, max: 12 }), day: fc.integer({ min: 1, max: 28 }) });
const resetFields: fc.Arbitrary<ResetFields> = fc.oneof(
  fc.integer({ min: 0, max: 10_000 }).map((atMs): ResetFields => ({ kind: "instant", atMs })),
  fc.record({ zone: fc.constantFrom(...ZONES), hour: fc.integer({ min: 0, max: 23 }), minute: fc.integer({ min: 0, max: 59 }) }).map((r): ResetFields => ({ kind: "timeOfDay", ...r })),
  fc
    .record({ zone: fc.constantFrom(...ZONES), hour: fc.integer({ min: 0, max: 23 }), minute: fc.integer({ min: 0, max: 59 }), date: fc.option(dateFields, { nil: null }) })
    .map((r): ResetFields => ({ kind: "localTime", ...r })),
);
/** A pair of adjacent refusals sharing agent and limit type, their resets equal or differing in one drawn field. */
const pair = fc
  .tuple(fc.constantFrom("claude" as const, "codex" as const), fc.constantFrom<string | null>(null, "five_hour", "codex_usage_limit"), resetFields, fc.boolean(), fc.nat(), fc.string({ maxLength: 8 }), fc.nat({ max: 600_000 }), fc.nat({ max: 600_000 }))
  .map(([agent, limitType, fields, equal, pick, message, gap1, gap2]) => {
    const names = FIELDS[fields.kind];
    const second = equal ? fields : changed(fields, names[pick % names.length]!);
    return [
      { agent, limitType, reset: resetOf(fields), message, gap: gap1 },
      { agent, limitType, reset: resetOf(second), message, gap: gap2 },
    ];
  });
/** A sequence of segments, each one independent refusal or an adjacent pair drawn together. */
const sequence = fc.array(fc.oneof(refusal.map((r) => [r]), pair), { maxLength: 8 }).map((segments) => segments.flat());
const sameKey = (a: Keyed, b: Keyed): boolean => a.agent === b.agent && a.limitType === b.limitType && equalResets(a.reset, b.reset);

test("the runs partition the refusals into maximal blocks of the same limit", () => {
  fc.assert(
    fc.property(sequence, (refusals) => {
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

// W1-R2-S20-1: the coverage of every field, apart from sampling: a pair differing in one field alone is two runs of one
// refusal each, and a pair of separately constructed equal resets is one run of two.
const BASES: readonly ResetFields[] = [
  { kind: "instant", atMs: 1000 },
  { kind: "timeOfDay", zone: ZONES[0]!, hour: 10, minute: 3 },
  { kind: "localTime", zone: ZONES[0]!, hour: 10, minute: 3, date: { year: 2026, month: 11, day: 11 } },
  { kind: "localTime", zone: ZONES[0]!, hour: 10, minute: 3, date: null },
];
const runsOf = (resets: readonly LimitReset[]): readonly number[] => {
  let run: RefusalRun | null = null;
  const counts: number[] = [];
  resets.forEach((reset, i) => {
    const next = refusalRunAfter(run, new UsageLimited({ agent: "codex", message: "m", reset, limitType: "codex_usage_limit" }), i * 1000);
    if (next.count === 1 && run !== null) counts.push(run.count);
    run = next;
  });
  if (run !== null) counts.push((run as RefusalRun).count);
  return counts;
};
for (const base of BASES) {
  const label = base.kind === "localTime" ? `localTime ${base.date === null ? "time-only" : "dated"}` : base.kind;
  test(`${label}: equal resets built separately are one run of two`, () => {
    const [a, b] = [resetOf(base), resetOf(base)];
    assert.notEqual(a, b);
    assert.deepEqual(runsOf([a, b]), [2]);
  });
  for (const field of FIELDS[base.kind]) {
    test(`${label}: resets differing in ${field} alone are two runs of one`, () => {
      assert.deepEqual(runsOf([resetOf(base), resetOf(changed(base, field))]), [1, 1]);
    });
  }
}
