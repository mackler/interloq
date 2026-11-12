// Issue #267: recordsOnly against a reference predicate, over arbitrary actions and scopes, null included.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { recordsOnly } from "../src/correctionScope.ts";
import { dispositionWith, issueWith } from "./correctionScopeFixtures.ts";

const action = fc.constantFrom("accepted", "partially_accepted", "rejected", "no_change_needed", "clarification_requested" as const);
const scope = fc.constantFrom("work", "records", null);

test("recordsOnly holds exactly where the action accepts and both scopes are records", () => {
  fc.assert(
    fc.property(action, scope, scope, fc.boolean(), (a, issueScope, dispositionScope, present) => {
      const expected = present && (a === "accepted" || a === "partially_accepted") && issueScope === "records" && dispositionScope === "records";
      assert.equal(recordsOnly(present ? issueWith(issueScope) : undefined, dispositionWith(a, dispositionScope)), expected);
    }),
    { numRuns: 300 },
  );
});

// Issue #267, S9: amendableAfter against a reference model over arbitrary rounds of one id, overlaps included.
import { amendableAfter, type CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId } from "../src/round.ts";
import { logOf, type RoundSpec } from "./correctionScopeFixtures.ts";

test("amendableAfter partitions the collected ids, withdrawing exactly where an effective rejected self-correction follows the latest acceptance", () => {
  const round = fc.record({
    review: fc.constantFrom<"none" | "accepted" | "partially_accepted" | "rejected">("none", "accepted", "partially_accepted", "rejected"),
    self: fc.constantFrom<"none" | "rejected">("none", "rejected"),
  });
  fc.assert(
    fc.property(fc.array(round, { minLength: 1, maxLength: 6 }), (rounds) => {
      // The first round always accepts the id, so it is collected; another id keeps every round counted.
      const specs: RoundSpec[] = [{ issues: [["A", "accepted"]] }, ...rounds.map((r): RoundSpec => ({ issues: [["Z", "rejected"], ...(r.review === "none" ? [] : [["A", r.review] as const])], selfs: r.self === "none" ? [] : [["A", "rejected"]] }))];
      let state: "accepted" | "withdrawn" = "accepted";
      for (const r of rounds) {
        if (r.review === "accepted" || r.review === "partially_accepted") state = "accepted";
        else if (r.review === "none" && r.self === "rejected") state = "withdrawn";
      }
      const a: CollectedIssue = { id: "A" as IssueId, round: 1, scope: "records" };
      const got = amendableAfter([a], logOf(specs), 1);
      assert.deepEqual(got, state === "accepted" ? { amend: [a], withdrawn: [] } : { amend: [], withdrawn: [a] });
    }),
    { numRuns: 300 },
  );
});
