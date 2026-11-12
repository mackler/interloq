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

// Issue #267, S9 (W1-R1-1): which collected records-only corrections are amended, over logs appendRound wrote.
import { amendableAfter } from "../src/correctionScope.ts";
import type { CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId } from "../src/round.ts";
import { logOf } from "./correctionScopeFixtures.ts";

const A: CollectedIssue = { id: "A" as IssueId, round: 1, scope: "records" };
const B: CollectedIssue = { id: "B" as IssueId, round: 1, scope: "records" };

test("amendableAfter keeps an id accepted and then raised again and rejected", () => {
  assert.deepEqual(amendableAfter([A], logOf([{ issues: [["A", "partially_accepted"]] }, { issues: [["A", "rejected"]] }]), 1), { amend: [A], withdrawn: [] });
});

test("amendableAfter withdraws an id whose rejected self-correction follows its acceptance", () => {
  assert.deepEqual(amendableAfter([A, B], logOf([{ issues: [["A", "accepted"], ["B", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]] }]), 1), { amend: [B], withdrawn: [A] });
});

test("amendableAfter keeps an id accepted again after a withdrawal, and a user decision keeps a withdrawal", () => {
  const again = logOf([{ issues: [["A", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]] }, { issues: [["A", "accepted"]] }]);
  assert.deepEqual(amendableAfter([A], again, 1), { amend: [A], withdrawn: [] });
  const kept = logOf([{ issues: [["A", "accepted"]] }, { issues: [["C", "rejected"]], selfs: [["A", "rejected"]], user: "A" }]);
  assert.deepEqual(amendableAfter([A], kept, 1), { amend: [], withdrawn: [A] });
});

test("amendableAfter ignores a rejected self-correction in a round that also reviews the id", () => {
  const log = logOf([{ issues: [["A", "partially_accepted"]] }, { issues: [["A", "rejected"]], selfs: [["A", "rejected"]] }]);
  assert.deepEqual(amendableAfter([A], log, 1), { amend: [A], withdrawn: [] });
});
