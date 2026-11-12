// Issue #267: the one statement of when an accepted correction of the code review changes only the run's records.
import assert from "node:assert/strict";
import { test } from "node:test";
import { recordsOnly } from "../src/correctionScope.ts";
import { dispositionWith, issueWith } from "./correctionScopeFixtures.ts";

test("an accepted or partly accepted correction both agents state records is records-only", () => {
  assert.equal(recordsOnly(issueWith("records"), dispositionWith("accepted", "records")), true);
  assert.equal(recordsOnly(issueWith("records"), dispositionWith("partially_accepted", "records")), true);
});

test("a disagreement, an omitted scope, a missing issue or a rejection is not records-only", () => {
  assert.equal(recordsOnly(issueWith("records"), dispositionWith("accepted", "work")), false);
  assert.equal(recordsOnly(issueWith("work"), dispositionWith("accepted", "records")), false);
  assert.equal(recordsOnly(issueWith(null), dispositionWith("accepted", "records")), false);
  assert.equal(recordsOnly(issueWith("records"), dispositionWith("accepted", null)), false);
  assert.equal(recordsOnly(undefined, dispositionWith("accepted", "records")), false);
  assert.equal(recordsOnly(issueWith("records"), dispositionWith("rejected", "records")), false);
});
