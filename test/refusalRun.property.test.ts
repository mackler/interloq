// Issue #264: the runs of refusals refusalRunAfter builds partition a call's refusals into maximal blocks of the same
// limit, each run's count and times its block's.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { UsageLimited } from "../src/errors.ts";
import type { LimitReset } from "../src/limitReset.ts";
import { type RefusalRun, refusalRunAfter, sameLimit } from "../src/refusalRun.ts";

const RESETS: readonly LimitReset[] = [{ kind: "unknown" }, { kind: "instant", atMs: 1000 }, { kind: "instant", atMs: 2000 }];
const refusal = fc.record({
  agent: fc.constantFrom("claude" as const, "codex" as const),
  limitType: fc.constantFrom<string | null>(null, "five_hour", "codex_usage_limit"),
  reset: fc.constantFrom(...RESETS),
  message: fc.string({ maxLength: 8 }),
  gap: fc.nat({ max: 600_000 }),
});
const keyOf = (r: { agent: string; limitType: string | null; reset: LimitReset }) => JSON.stringify([r.agent, r.limitType, r.reset]);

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
        if (run !== null) assert.equal(sameLimit(run, error), keyOf(run) === keyOf(r));
        const next = refusalRunAfter(run, error, at);
        if (next.count === 1 && run !== null) runs.push(run);
        run = next;
      }
      if (run !== null) runs.push(run);
      // The reference: maximal blocks of equal keys.
      const blocks: { key: string; first: number; latest: number; count: number }[] = [];
      refusals.forEach((r, i) => {
        const last = blocks.at(-1);
        const t = times[i] ?? 0;
        if (last !== undefined && last.key === keyOf(r)) blocks[blocks.length - 1] = { ...last, latest: t, count: last.count + 1 };
        else blocks.push({ key: keyOf(r), first: t, latest: t, count: 1 });
      });
      assert.deepEqual(runs.map((x) => ({ key: keyOf(x), first: x.firstMs, latest: x.latestMs, count: x.count })), blocks);
    }),
    { numRuns: 300 },
  );
});

test("a continued run keeps the line it last wrote; a new run has none", () => {
  const error = new UsageLimited({ agent: "codex", message: "m", reset: { kind: "unknown" }, limitType: "codex_quota" });
  const first = refusalRunAfter(null, error, 0);
  assert.equal(first.written, null);
  const second = refusalRunAfter({ ...first, written: "line" }, error, 5);
  assert.equal(second.written, "line");
  assert.equal(second.count, 2);
  const other = refusalRunAfter(second, new UsageLimited({ agent: "claude", message: "m", reset: { kind: "unknown" }, limitType: "codex_quota" }), 9);
  assert.deepEqual([other.count, other.written], [1, null]);
});
