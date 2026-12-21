// Issue #288: the lines a code review ends with name the repetitions of corrections already collected.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue, Repetition } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const id = (s: string): IssueId => s as IssueId;
const header: CollectedIssue = { id: id("W3-R1-1"), round: 1, scope: "work", made: null, withoutReview: false };
const joined: CollectedIssue = { id: id("W3-R1-5-1"), round: 1, scope: "trivial", made: null, withoutReview: false };
const reps: readonly Repetition[] = [
  { id: id("W3-R2-7-1"), of: id("W3-R1-1") },
  { id: id("W3-R2-5-1"), of: id("W3-R1-5-1") },
];
const lines = (round: number, issues: readonly CollectedIssue[], repetitions?: readonly Repetition[]): readonly string[] =>
  repetitions === undefined
    ? [
        prompts.collectedLeaveLine("Code review 3", round, issues, []),
        prompts.recordsAmendedLine("Code review 3", round, issues),
        prompts.correctingInPlaceLine("Code review 3", round, issues),
        prompts.madeInPlaceConvergedLine("Code review 3", round, issues),
      ]
    : [
        prompts.collectedLeaveLine("Code review 3", round, issues, [], 0, repetitions),
        prompts.recordsAmendedLine("Code review 3", round, issues, repetitions),
        prompts.correctingInPlaceLine("Code review 3", round, issues, repetitions),
        prompts.madeInPlaceConvergedLine("Code review 3", round, issues, repetitions),
      ];

test("each ending line names the repetitions as already collected and never says the cycle raised none", () => {
  for (const line of lines(2, [header, joined], reps)) {
    assert.ok(line.includes("raised no counted issue in cycle 2 other than repetitions of corrections already collected"), line);
    assert.ok(line.includes("W3-R2-7-1 repeats W3-R1-1"), line);
    assert.ok(line.includes("W3-R2-5-1 repeats W3-R1-5-1"), line);
    assert.ok(!line.includes("raised none in cycle 2"), line);
    assert.ok(!line.includes("raised only"), line);
  }
});

const idArb = fc.stringMatching(/^W[1-9]-R[1-9]-[1-9]$/).map(id);
test("(property) with repetitions every line names each with its target; without, the text is unchanged", () => {
  fc.assert(
    fc.property(
      fc.string({ minLength: 1, maxLength: 12 }),
      fc.integer({ min: 1, max: 9 }),
      fc.array(fc.record({ id: idArb, round: fc.integer({ min: 1, max: 9 }), withoutReview: fc.boolean() }), { minLength: 1, maxLength: 4 }),
      fc.array(fc.record({ id: idArb, of: idArb }), { minLength: 1, maxLength: 4 }),
      (heading, round, raw, repetitions) => {
        const issues = raw.map((i): CollectedIssue => ({ ...i, scope: "records", made: null }));
        const withReps = [
          prompts.collectedLeaveLine(heading, round, issues, [], 0, repetitions),
          prompts.recordsAmendedLine(heading, round, issues, repetitions),
          prompts.correctingInPlaceLine(heading, round, issues, repetitions),
          prompts.madeInPlaceConvergedLine(heading, round, issues, repetitions),
        ];
        for (const line of withReps) {
          assert.ok(line.includes("already collected"), line);
          assert.ok(!line.includes(`raised none in cycle`), line);
          for (const r of repetitions) assert.ok(line.includes(`${r.id} repeats ${r.of}`), line);
        }
        const empty = [
          prompts.collectedLeaveLine(heading, round, issues, [], 0, []),
          prompts.recordsAmendedLine(heading, round, issues, []),
          prompts.correctingInPlaceLine(heading, round, issues, []),
          prompts.madeInPlaceConvergedLine(heading, round, issues, []),
        ];
        assert.deepEqual(empty, [
          prompts.collectedLeaveLine(heading, round, issues, []),
          prompts.recordsAmendedLine(heading, round, issues),
          prompts.correctingInPlaceLine(heading, round, issues),
          prompts.madeInPlaceConvergedLine(heading, round, issues),
        ]);
      },
    ),
    { numRuns: 200 },
  );
});

