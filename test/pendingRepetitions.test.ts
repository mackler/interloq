// Issue #288: pendingRepetitions, the accepted repetitions of a correction still pending in the same code review.
import assert from "node:assert/strict";
import { test } from "node:test";
import { pendingRepetitions, type CollectedIssue } from "../src/correctionScope.ts";
import type { IssueId, ValidatedDisposition, ValidatedRound } from "../src/round.ts";
import type * as S from "../src/schema.ts";

const id = (s: string): IssueId => s as IssueId;
const collected = (cid: string, round: number, made: number | null = null): CollectedIssue => ({ id: id(cid), round, scope: "work", made, withoutReview: false });
const disposition = (did: string, action: S.Action, duplicateOf: string | null): ValidatedDisposition => ({
  id: id(did), action, rationale: "r", duplicateOf: duplicateOf === null ? null : id(duplicateOf), reverses: null, taskDispute: false, workEffect: null, position: null, resolution: null, correctionScope: null,
});
const roundOf = (n: number, dispositions: readonly ValidatedDisposition[]): ValidatedRound => ({
  phase: 1, round: n, review: { issues: [] }, dispositions, selfCorrections: [], notes: [], reviewerFeedback: "", questionsForUser: [], correctionPassages: [],
});
const pending = [collected("W1-R1-1", 1), collected("W1-R1-1-1", 1)];
const qualifying = disposition("W1-R2-1", "accepted", "W1-R1-1");

test("an accepted and a partially accepted repetition of a pending correction are returned with their targets", () => {
  const round = roundOf(2, [qualifying, disposition("W1-R2-1-1", "partially_accepted", "W1-R1-1-1")]);
  assert.deepEqual(pendingRepetitions(round, pending), [{ id: "W1-R2-1", of: "W1-R1-1" }, { id: "W1-R2-1-1", of: "W1-R1-1-1" }]);
});

for (const action of ["rejected", "no_change_needed"] as const) {
  test(`a ${action} disposition with duplicate_of is not a repetition`, () => {
    const round = roundOf(2, [qualifying, disposition("W1-R2-2", action, "W1-R1-1-1")]);
    assert.deepEqual(pendingRepetitions(round, pending), [{ id: "W1-R2-1", of: "W1-R1-1" }]);
  });
}

test("a repetition of a correction made in place is not returned", () => {
  const round = roundOf(3, [qualifying, disposition("W1-R3-2", "accepted", "W1-R1-9")]);
  assert.deepEqual(pendingRepetitions(round, [...pending, collected("W1-R1-9", 1, 2)]), [{ id: "W1-R2-1", of: "W1-R1-1" }]);
});

test("a duplicate of an id first accepted in the same cycle is not returned", () => {
  const round = roundOf(2, [qualifying, disposition("W1-R2-3", "accepted", "W1-R2-4")]);
  assert.deepEqual(pendingRepetitions(round, [...pending, collected("W1-R2-4", 2)]), [{ id: "W1-R2-1", of: "W1-R1-1" }]);
});

test("a disposition with no duplicate is not returned", () => {
  const round = roundOf(2, [qualifying, disposition("W1-R2-5", "accepted", null)]);
  assert.deepEqual(pendingRepetitions(round, pending), [{ id: "W1-R2-1", of: "W1-R1-1" }]);
});

test("a repetition of a correction made and pending again is returned", () => {
  const round = roundOf(4, [disposition("W1-R4-1", "accepted", "W1-R1-9")]);
  assert.deepEqual(pendingRepetitions(round, [collected("W1-R1-9", 1, 2), collected("W1-R1-9", 3)]), [{ id: "W1-R4-1", of: "W1-R1-9" }]);
});
