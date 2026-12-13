// Issue #288: pendingRepetitions against a reference model over generated collected lists and rounds.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { pendingRepetitions, type CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId, ValidatedDisposition, ValidatedRound } from "../src/round.ts";
import type * as S from "../src/schema.ts";

const ids = ["A", "B", "C", "D"] as const;
const action = fc.constantFrom<S.Action>("accepted", "partially_accepted", "rejected", "no_change_needed", "clarification_requested");
const collectedArb = fc.array(fc.record({ id: fc.constantFrom(...ids), round: fc.integer({ min: 1, max: 5 }), made: fc.option(fc.integer({ min: 1, max: 5 }), { nil: null }) }), { maxLength: 6 }).map((cs) =>
  cs.map((c): CollectedIssue => ({ id: c.id as IssueId, round: c.round, scope: "work", made: c.made, withoutReview: false })),
);
const dispositionArb = fc.record({ id: fc.constantFrom("X1", "X2", "X3"), action, dup: fc.option(fc.constantFrom(...ids, "Z"), { nil: null }) }).map(
  (d): ValidatedDisposition => ({ id: d.id as IssueId, action: d.action, rationale: "r", duplicateOf: d.dup as IssueId | null, reverses: null, taskDispute: false, workEffect: null, position: null, resolution: null, correctionScope: null }),
);

test("pendingRepetitions equals the reference model", () => {
  fc.assert(
    fc.property(collectedArb, fc.integer({ min: 1, max: 6 }), fc.array(dispositionArb, { maxLength: 4 }), (collected, n, dispositions) => {
      const round: ValidatedRound = { phase: 1, round: n, review: { issues: [] }, dispositions, selfCorrections: [], notes: [], reviewerFeedback: "", questionsForUser: [], correctionPassages: [] };
      const expected = dispositions
        .filter((d) => (d.action === "accepted" || d.action === "partially_accepted") && d.duplicateOf !== null && collected.some((c) => c.id === d.duplicateOf && c.made === null && c.round < n))
        .map((d) => ({ id: d.id, of: d.duplicateOf }));
      assert.deepEqual(pendingRepetitions(round, collected), expected);
    }),
    { numRuns: 300 },
  );
});
