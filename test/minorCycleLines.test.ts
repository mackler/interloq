// Issue #287: the lines a code review ends with name a later cycle's minor issues as collected, never as left unreviewed.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue, Repetition } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const id = (s: string): IssueId => s as IssueId;
const collected: readonly CollectedIssue[] = [
  { id: id("W1-R2-1-1"), round: 2, scope: "work", made: null, withoutReview: false },
  { id: id("W1-R2-1-2"), round: 2, scope: "work", made: null, withoutReview: false },
];
const lines = (round: number, issues: readonly CollectedIssue[], repetitions: readonly Repetition[], minor: prompts.SetApartMinor): readonly string[] => [
  prompts.collectedLeaveLine("Code review 1", round, issues, [], 0, repetitions, minor),
  prompts.recordsAmendedLine("Code review 1", round, issues, repetitions, minor),
  prompts.correctingInPlaceLine("Code review 1", round, issues, repetitions, minor),
  prompts.madeInPlaceConvergedLine("Code review 1", round, issues, repetitions, minor),
];
const NOT_LEFT = /unreviewed|not reviewed|\bleft\b/i;

test("each ending line names a later cycle's minor issues as collected", () => {
  for (const line of lines(2, collected, [], { collected: ["W1-R2-1-1", "W1-R2-1-2"], notAccepted: [] })) {
    assert.ok(line.includes("raised no counted issue in cycle 2"), line);
    assert.ok(line.includes("W1-R2-1-1") && line.includes("W1-R2-1-2"), line);
    assert.ok(line.includes("W1-R2-1-1, W1-R2-1-2 were collected"), line);
    assert.ok(line.includes("only in its first cycle"), line);
    assert.ok(!NOT_LEFT.test(line), line);
  }
});

test("a minor issue not accepted is named as not accepted", () => {
  for (const line of lines(2, collected.slice(0, 1), [], { collected: ["W1-R2-1-1"], notAccepted: ["W1-R2-1-3"] })) {
    assert.ok(line.includes("W1-R2-1-1 was collected"), line);
    assert.ok(line.includes("W1-R2-1-3 was not accepted"), line);
    assert.ok(!NOT_LEFT.test(line), line);
  }
});

test("repetitions and minor issues are both named", () => {
  const reps: readonly Repetition[] = [{ id: id("W1-R2-2-1"), of: id("W1-R1-1") }];
  for (const line of lines(2, collected, reps, { collected: ["W1-R2-1-1"], notAccepted: [] })) {
    assert.ok(line.includes("W1-R2-2-1 repeats W1-R1-1"), line);
    assert.ok(line.includes("W1-R2-1-1 was collected"), line);
    assert.ok(line.includes("only in its first cycle"), line);
  }
});

test("minorConvergedLine names the minor issues not accepted", () => {
  const line = prompts.minorConvergedLine("Work review 1", 2, { collected: [], notAccepted: ["W1-R2-1", "W1-R2-2"] });
  assert.ok(line.includes("cycle 2"), line);
  assert.ok(line.includes("W1-R2-1, W1-R2-2 were not accepted"), line);
  assert.ok(line.includes("only in its first cycle"), line);
  assert.ok(line.endsWith("; nothing is left to correct."), line);
  assert.ok(!NOT_LEFT.test(line.slice(0, line.lastIndexOf(";"))), line);
});

const idArb = fc.stringMatching(/^W[1-9]-R[1-9]-[1-9]$/).map(id);
test("(property) with no minor issue set apart every line is as before", () => {
  fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 20 }),
      fc.array(fc.record({ id: idArb, round: fc.integer({ min: 1, max: 20 }), withoutReview: fc.boolean() }), { minLength: 1, maxLength: 4 }),
      fc.array(fc.record({ id: idArb, of: idArb }), { maxLength: 3 }),
      (round, raw, repetitions) => {
        const issues = raw.map((i): CollectedIssue => ({ ...i, scope: "records", made: null }));
        assert.deepEqual(lines(round, issues, repetitions, prompts.NO_MINOR_SET_APART), [
          prompts.collectedLeaveLine("Code review 1", round, issues, [], 0, repetitions),
          prompts.recordsAmendedLine("Code review 1", round, issues, repetitions),
          prompts.correctingInPlaceLine("Code review 1", round, issues, repetitions),
          prompts.madeInPlaceConvergedLine("Code review 1", round, issues, repetitions),
        ]);
      },
    ),
  );
});
