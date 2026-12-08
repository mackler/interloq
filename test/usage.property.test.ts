import { CLAUDE_AGENTS, type ClaudeAgent } from "../src/agents.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { LIMIT_WAIT_OUTCOMES } from "../src/schema.ts";
import { callCosts, type LimitWait, summarizeUsage, type UsageLine } from "../src/usage.ts";

// Row 7 of the table in recommendation E of docs/functional-design-review.md.
const RUNS = { numRuns: 200, seed: 20260925 };
const record = <T>(shape: { [K in keyof T]: fc.Arbitrary<T[K]> }): fc.Arbitrary<T> => fc.record(shape, { noNullPrototype: true }) as fc.Arbitrary<T>;
const cost = fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true });
const arbClaude = (sessions: readonly string[]): fc.Arbitrary<UsageLine> =>
  // Issue #276: either Claude agent; a reviewer's sessions are its own ids, as no session is shared between two agents.
  fc.constantFrom(...CLAUDE_AGENTS).chain((agent) =>
    record<UsageLine>({ agent: fc.constant(agent), session: fc.oneof(fc.constantFrom(...sessions.map((id) => (agent === "claude" ? id : `r-${id}`))), fc.constant(null)), turns: fc.integer({ min: 0, max: 20 }), totalCostUsd: fc.option(cost, { nil: null }) } as never),
  );
const arbCodex: fc.Arbitrary<UsageLine> = record({ agent: fc.constant("codex" as const), thread: fc.option(fc.string(), { nil: null }), inputTokens: fc.nat(1e6), outputTokens: fc.nat(1e6) });
const arbLines = fc.array(fc.oneof(arbClaude(["s-1", "s-2", "s-3"]), arbCodex), { maxLength: 12 });
const close = (a: number, b: number): void => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("property: the cost is the sum of each identified session's last numeric total plus the unidentified totals; tokens add", () => {
  fc.assert(
    fc.property(arbLines, (lines) => {
      const summary = summarizeUsage({ calls: lines, waits: [] });
      // Issue #276: each Claude agent's totals are those of its own lines.
      const totals = (agent: ClaudeAgent) => {
        const own = lines.flatMap((l) => (l.agent === agent ? [l] : []));
        const last = new Map<string, number>();
        let unidentified = 0;
        for (const l of own) {
          if (l.session === null) unidentified += l.totalCostUsd ?? 0;
          else if (l.totalCostUsd !== null) last.set(l.session, l.totalCostUsd);
        }
        return { calls: own.length, unidentified: own.filter((l) => l.session === null).length, cost: [...last.values()].reduce((a, b) => a + b, 0) + unidentified };
      };
      const claude = totals("claude");
      const reviewer = totals("claudeReviewer");
      close(summary.costUsd, claude.cost);
      assert.equal(summary.claudeCalls, claude.calls);
      assert.equal(summary.unidentifiedCalls, claude.unidentified);
      close(summary.reviewerCostUsd, reviewer.cost);
      assert.equal(summary.reviewerCalls, reviewer.calls);
      const codex = lines.flatMap((l) => (l.agent === "codex" ? [l] : []));
      assert.equal(summary.codexTurns, codex.length);
      assert.equal(summary.inputTokens, codex.reduce((s, l) => s + l.inputTokens, 0));
      assert.equal(summary.outputTokens, codex.reduce((s, l) => s + l.outputTokens, 0));
    }),
    RUNS,
  );
});

test("property: earlier totals of a session do not change the result, and interleaving independent sessions preserves it", () => {
  fc.assert(
    fc.property(arbLines, cost, (lines, earlier) => {
      const withEarlier = lines.flatMap((l) => (l.agent === "claude" && l.session !== null && l.totalCostUsd !== null ? [{ ...l, totalCostUsd: earlier }, l] : [l]));
      close(summarizeUsage({ calls: withEarlier, waits: [] }).costUsd, summarizeUsage({ calls: lines, waits: [] }).costUsd);
    }),
    RUNS,
  );
  fc.assert(
    fc.property(fc.array(arbClaude(["a"]), { maxLength: 6 }), fc.array(arbClaude(["b"]), { maxLength: 6 }), fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }), (a, b, picks) => {
      // Interleave a and b, each in its own order.
      const merged: UsageLine[] = [];
      let i = 0;
      let j = 0;
      for (const pick of picks) {
        if (pick && i < a.length) merged.push(a[i++]);
        else if (j < b.length) merged.push(b[j++]);
        else if (i < a.length) merged.push(a[i++]);
      }
      merged.push(...a.slice(i), ...b.slice(j));
      close(summarizeUsage({ calls: merged, waits: [] }).costUsd, summarizeUsage({ calls: [...a, ...b], waits: [] }).costUsd);
    }),
    RUNS,
  );
});

// Issue #68: the time waited is the sum of the waits' actual spans, whatever their scheduled ends.
const arbWait: fc.Arbitrary<LimitWait> = fc
  .tuple(fc.nat(1e12), fc.nat(1e9), fc.nat(1e9), fc.constantFrom(...LIMIT_WAIT_OUTCOMES), fc.constantFrom("reset" as const, "pastReset" as const, "noKnownEnd" as const))
  .map(([fromMs, scheduled, actual, outcome, basis]) => ({ agent: "claude", limitType: null, basis, fromMs, untilMs: fromMs + scheduled, endedMs: fromMs + actual, outcome }));

test("property: waitedMs is the sum of endedMs - fromMs over the waits, and limitWaits their count", () => {
  fc.assert(
    fc.property(arbLines, fc.array(arbWait, { maxLength: 6 }), (calls, waits) => {
      const summary = summarizeUsage({ calls, waits });
      assert.equal(summary.waitedMs, waits.reduce((sum, w) => sum + (w.endedMs - w.fromMs), 0));
      assert.equal(summary.limitWaits, waits.length);
      assert.equal(summary.lastInterrupted, waits.at(-1)?.outcome === "interrupted");
    }),
    RUNS,
  );
});

// Issue #122: the cost of each call attributed to its session.
test("property: with non-decreasing totals, a session's call costs sum to its last total, and none is negative", () => {
  const steps = fc.array(fc.tuple(fc.constantFrom("s-1", "s-2", "s-3"), fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true })), { maxLength: 15 });
  fc.assert(
    fc.property(steps, (increments) => {
      const totals = new Map<string, number>();
      const lines: UsageLine[] = increments.map(([session, inc]) => {
        const total = (totals.get(session) ?? 0) + inc;
        totals.set(session, total);
        return { agent: "claude", session, turns: 1, totalCostUsd: total };
      });
      const costs = callCosts(lines);
      for (const [session, last] of totals) close(costs.filter((c) => c.session === session).reduce((sum, c) => sum + (c.costUsd ?? 0), 0), last);
      assert.ok(costs.every((c) => c.costUsd !== null && c.costUsd >= -1e-9));
    }),
    RUNS,
  );
});

test("property (seam): the call costs of any lines sum to the summary's cost", () => {
  fc.assert(
    fc.property(arbLines, (lines) => {
      const summary = summarizeUsage({ calls: lines, waits: [] });
      // Issue #276: the calls of both Claude agents, Claude Code's own cost and the reviewer's.
      close(callCosts(lines).reduce((sum, c) => sum + (c.costUsd ?? 0), 0), summary.costUsd + summary.reviewerCostUsd);
    }),
    RUNS,
  );
});
