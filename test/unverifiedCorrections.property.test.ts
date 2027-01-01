// Code review 1 of issue #309 (W1-R1-2-1): withDecisions, the one fold of the developer's decisions that roundLog and
// decidedStartLog of src/reviewState.ts share, against a reference written from appendUserDecision's rule.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { keptBaselineOf, restatable } from "../src/keptCorrections.ts";
import { type DecisionEvent, withDecisions } from "../src/reviewState.ts";
import type { IssueId, LogEntry } from "../src/schema.ts";
import { decisionsReference } from "./decisionsReference.ts";

const ids = ["A", "B", "C", "D"];
const entryOf = (id: string, phase: number, round: number, source: "review" | "self_correction" | "user", superseded: boolean, kept: readonly string[], action: "accepted" | "rejected"): LogEntry => {
  const common = { id: id as IssueId, phase, round, superseded };
  switch (source) {
    case "user":
      return { ...common, source, problem: "p", action: "decided_by_user", rationale: "r" } as LogEntry;
    case "self_correction":
      return { ...common, source, problem: "p", action: "plan_error", rationale: "r", file_change: null, kept_passages: kept, planner_position: null, resolution: null, investigations: [] } as LogEntry;
    case "review":
      return { ...common, source, severity: "major", location: "l", problem: "p", evidence: "e", action, rationale: "r", duplicate_of: null, reverses: null, reviewer_position: null, planner_position: null, resolution: null, investigations: [], file_change: null, task_dispute: false, work_effects: null, kept_passages: kept } as LogEntry;
  }
};
const entryArb = fc
  .record({ id: fc.constantFrom(...ids), phase: fc.integer({ min: 1, max: 3 }), round: fc.integer({ min: 1, max: 5 }), source: fc.constantFrom("review" as const, "self_correction" as const, "user" as const), superseded: fc.boolean(), kept: fc.array(fc.constantFrom("p", "q"), { maxLength: 2 }), action: fc.constantFrom("accepted" as const, "rejected" as const) })
  .map((e) => entryOf(e.id, e.phase, e.round, e.source, e.superseded, e.kept, e.action));
const decisionArb = fc.record({ subject: fc.constant("s"), id: fc.option(fc.constantFrom(...ids, "Z"), { nil: null }), decision: fc.string({ maxLength: 4 }), phase: fc.integer({ min: 1, max: 3 }), round: fc.integer({ min: 1, max: 9 }) }).map((d) => ({ ...d, id: d.id as IssueId | null }) as DecisionEvent);

test("(P12) withDecisions agrees with its reference; each decided id's one current entry is its last decision's; the rest unchanged; no decided id protected", () => {
  fc.assert(
    fc.property(fc.array(entryArb, { maxLength: 12 }), fc.array(decisionArb, { maxLength: 6 }), (entries, decisions) => {
      const result = withDecisions(entries, decisions);
      assert.deepEqual(result, decisionsReference(entries, decisions));
      const decided = new Set(decisions.flatMap((d) => (d.id === null ? [] : [d.id as string])));
      for (const id of decided) {
        const lastDecision = decisions.filter((d) => d.id === id).at(-1)!;
        const currentOf = result.filter((e) => e.id === id && !e.superseded);
        assert.equal(currentOf.length, 1);
        assert.ok(currentOf[0]!.source === "user" && currentOf[0]!.phase === lastDecision.phase && currentOf[0]!.rationale === lastDecision.decision);
      }
      assert.deepEqual(result.filter((e) => !decided.has(e.id)), entries.filter((e) => !decided.has(e.id)));
      for (const phase of [1, 2, 3]) {
        assert.ok(!keptBaselineOf(result, phase).some((c) => decided.has(c.id)));
        assert.ok(![...restatable(result, phase)].some((id) => decided.has(id)));
      }
    }),
    { numRuns: 300 },
  );
});
