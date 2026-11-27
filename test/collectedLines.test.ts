// Issue #267: the lines a collecting code review ends with name every accepted issue with the cycle it was accepted in.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const one: CollectedIssue = { id: "W1-R1-S1-1" as IssueId, round: 1, scope: "work", made: null };

test("the leave line names the issue, its cycle and the return to planning, as the requirements' example", () => {
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [one]), "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) and raised none in cycle 2; Interloq returns to planning to carry it out.");
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 2, [{ ...one, scope: "records", made: null }]),
    "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) whose corrections change only the execution's report, and raised none in cycle 2; Claude Code amends the report, and cycle 3 reviews it.",
  );
});

test("both lines (property) name every issue's id with its cycle, the count and the ending cycle", () => {
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }), scope: fc.constantFrom("work" as const, "records" as const) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), fc.integer({ min: 1, max: 9 }), (raw, ending) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: null }));
      for (const line of [prompts.collectedLeaveLine("Work review 1", ending, issues), prompts.recordsAmendedLine("Work review 1", ending, issues)]) {
        for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
        assert.ok(line.includes(`accepted ${issues.length} issue${issues.length === 1 ? "" : "s"}`), line);
        assert.ok(line.includes(`raised none in cycle ${ending}`), line);
        assert.ok(!line.includes("raised no new issue"), line);
      }
      assert.ok(prompts.collectedLeaveLine("Work review 1", ending, issues).includes("returns to planning"));
    }),
    { numRuns: 300 },
  );
});

// Issue #267, S9: the line of corrections withdrawn before the amendment names every id with its cycle.
test("the withdrawn line names each id and its cycle, and that Interloq did not record it", () => {
  assert.equal(
    prompts.correctionsWithdrawnLine("Work review 1", [{ ...one, scope: "records", made: null }]),
    "Work review 1: the correction of W1-R1-S1-1 (cycle 1) was withdrawn before the amendment, so Interloq did not record it.",
  );
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), (raw) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records", made: null }));
      const line = prompts.correctionsWithdrawnLine("Work review 1", issues);
      for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
      assert.ok(line.includes(issues.length === 1 ? "was withdrawn" : "were withdrawn"), line);
    }),
    { numRuns: 300 },
  );
});

// Issue #269: the lines of corrections made in place, and the leave line's clause naming those already made.
test("the in-place lines and the leave line's made clause, as the plan words them", () => {
  const check: CollectedIssue = { ...one, scope: "check" };
  assert.equal(
    prompts.correctingInPlaceLine("Work review 1", 2, [check]),
    "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) whose corrections are records, checks to run or trivial edits, and raised none in cycle 2; Claude Code makes them in this review's session, and cycle 3 reviews them.",
  );
  assert.equal(prompts.madeInPlaceConvergedLine("Work review 1", 3, [{ ...check, made: 2 }]), "Work review 1 made 1 correction in place (W1-R1-S1-1, cycle 1) and raised none in cycle 3; Interloq goes on without a new plan.");
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [one], []), prompts.collectedLeaveLine("Work review 1", 2, [one]));
  const leave = prompts.collectedLeaveLine("Work review 1", 4, [{ ...one, id: "W1-R3-1" as IssueId, round: 3 }], [{ ...check, made: 2 }]);
  assert.ok(leave.includes("W1-R3-1, cycle 3") && leave.includes("W1-R1-S1-1") && leave.includes("made in place"), leave);
});

test("the in-place lines (property) name every id with its cycle and the ending cycle", () => {
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), fc.integer({ min: 1, max: 9 }), (raw, ending) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "check", made: null }));
      const made = issues.map((i) => ({ ...i, made: ending - 1 }));
      for (const line of [prompts.correctingInPlaceLine("Work review 1", ending, issues), prompts.madeInPlaceConvergedLine("Work review 1", ending, made), prompts.collectedLeaveLine("Work review 1", ending, [one], made)]) {
        for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
        assert.ok(line.includes(`raised none in cycle ${ending}`), line);
      }
    }),
    { numRuns: 300 },
  );
});
