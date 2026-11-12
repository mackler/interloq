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
