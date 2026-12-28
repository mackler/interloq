// Issue #267: the lines a collecting code review ends with name every accepted issue with the cycle it was accepted in.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const one: CollectedIssue = { id: "W1-R1-S1-1" as IssueId, round: 1, scope: "work", made: null, withoutReview: false };

test("the leave line names the issue, its cycle and the return to planning, as the requirements' example (role names)", () => {
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [one]), "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) and raised none in cycle 2; Interloq returns to planning to carry it out.");
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 2, [{ ...one, scope: "records", made: null, withoutReview: false }]),
    "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) whose corrections change only the execution's report, and raised none in cycle 2; Interloq asks the implementer to amend the report, and cycle 3 is to review it alone, in one request.",
  );
});

test("both lines (property) name every issue's id with its cycle, the count and the ending cycle", () => {
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }), scope: fc.constantFrom("work" as const, "records" as const) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), fc.integer({ min: 1, max: 9 }), (raw, ending) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: null, withoutReview: false }));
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
    prompts.correctionsWithdrawnLine("Work review 1", [{ ...one, scope: "records", made: null, withoutReview: false }]),
    "Work review 1: the correction of W1-R1-S1-1 (cycle 1) was withdrawn before the amendment, so Interloq did not record it.",
  );
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), (raw) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records", made: null, withoutReview: false }));
      const line = prompts.correctionsWithdrawnLine("Work review 1", issues);
      for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
      assert.ok(line.includes(issues.length === 1 ? "was withdrawn" : "were withdrawn"), line);
    }),
    { numRuns: 300 },
  );
});

// Issue #269: the lines of corrections made in place, and the leave line's clause naming those already made.
test("the in-place lines and the leave line's made clause, as the plan words them (role names)", () => {
  const trivialIssue: CollectedIssue = { ...one, scope: "trivial" };
  assert.equal(
    prompts.correctingInPlaceLine("Work review 1", 2, [trivialIssue]),
    "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) whose corrections are records or trivial edits, and raised none in cycle 2; Interloq asks the implementer to make them in this review's session, and cycle 3 is to review them alone, in one request.",
  );
  assert.ok(!prompts.correctingInPlaceLine("Work review 1", 2, [trivialIssue]).includes("checks to run"));
  assert.equal(prompts.madeInPlaceConvergedLine("Work review 1", 3, [{ ...trivialIssue, made: 2 }]), "Work review 1 made 1 correction in place (W1-R1-S1-1, cycle 1) and raised none in cycle 3; Interloq goes on without a new plan.");
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [one], []), prompts.collectedLeaveLine("Work review 1", 2, [one]));
  const leave = prompts.collectedLeaveLine("Work review 1", 4, [{ ...one, id: "W1-R3-1" as IssueId, round: 3 }], [{ ...trivialIssue, made: 2 }]);
  assert.ok(leave.includes("W1-R3-1, cycle 3") && leave.includes("W1-R1-S1-1") && leave.includes("made in place"), leave);
});

test("the in-place lines (property) name every id with its cycle and the ending cycle", () => {
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), fc.integer({ min: 1, max: 9 }), (raw, ending) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "trivial", made: null, withoutReview: false }));
      const made = issues.map((i) => ({ ...i, made: ending - 1 }));
      for (const line of [prompts.correctingInPlaceLine("Work review 1", ending, issues), prompts.madeInPlaceConvergedLine("Work review 1", ending, made), prompts.collectedLeaveLine("Work review 1", ending, [one], made)]) {
        for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
        assert.ok(line.includes(`raised none in cycle ${ending}`), line);
      }
    }),
    { numRuns: 300 },
  );
});

// Issue #273: the batch lines follow the batch, in three cases, and a closing round is named as raising no counted issue.
test("the batch lines in their three cases, the all-reviewed case unchanged (role names)", () => {
  const reviewed: CollectedIssue = { ...one, id: "W1-R1-1" as IssueId, scope: "records" };
  const exempt: CollectedIssue = { ...one, id: "W1-R3-1" as IssueId, round: 3, scope: "records", withoutReview: true };
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 3, [exempt]),
    "Work review 1 accepted 1 issue (W1-R3-1, cycle 3) whose corrections change only the execution's report, and raised no counted issue in cycle 3; Interloq asks the implementer to amend the report; no correction needs review, so no further cycle is to follow.",
  );
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 3, [reviewed, exempt]),
    "Work review 1 accepted 2 issues (W1-R1-1, cycle 1; W1-R3-1, cycle 3) whose corrections change only the execution's report, and raised no counted issue in cycle 3; Interloq asks the implementer to amend the report; cycle 4 is to review W1-R1-1 alone, in one request, and W1-R3-1 is to be made without review.",
  );
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 3, [reviewed]),
    "Work review 1 accepted 1 issue (W1-R1-1, cycle 1) whose corrections change only the execution's report, and raised none in cycle 3; Interloq asks the implementer to amend the report, and cycle 4 is to review it alone, in one request.",
  );
  const trivialIssue: CollectedIssue = { ...one, id: "W1-R2-1" as IssueId, round: 2, scope: "trivial" };
  assert.equal(
    prompts.correctingInPlaceLine("Work review 1", 3, [trivialIssue, exempt]),
    "Work review 1 accepted 2 issues (W1-R2-1, cycle 2; W1-R3-1, cycle 3) whose corrections are records or trivial edits, and raised no counted issue in cycle 3; Interloq asks the implementer to make them in this review's session; cycle 4 is to review W1-R2-1 alone, in one request, and W1-R3-1 is to be made without review.",
  );
  assert.equal(
    prompts.correctingInPlaceLine("Work review 1", 3, [exempt]),
    "Work review 1 accepted 1 issue (W1-R3-1, cycle 3) whose corrections are records or trivial edits, and raised no counted issue in cycle 3; Interloq asks the implementer to make them in this review's session; no correction needs review, so no further cycle is to follow.",
  );
  assert.equal(
    prompts.madeInPlaceConvergedLine("Work review 1", 3, [{ ...exempt, made: 3 }]),
    "Work review 1 made 1 correction in place (W1-R3-1, cycle 3) and raised no counted issue in cycle 3; Interloq goes on without a new plan.",
  );
  // An issue made without review in an earlier cycle does not make this cycle a closing round.
  assert.ok(prompts.madeInPlaceConvergedLine("Work review 1", 4, [{ ...exempt, made: 3 }]).includes("raised none in cycle 4"));
});

// Issue #273, W1-R1-1-2 and W1-R5-1: the leave line names a closing round as raising no counted issue, and says which
// corrections made in place were reviewed and which were made without review.
test("the leave line names a closing round and splits the made corrections by whether a cycle reviewed them", () => {
  const work: CollectedIssue = { ...one, id: "W1-R1-1" as IssueId };
  const closing: CollectedIssue = { id: "W1-R2-1" as IssueId, round: 2, scope: "records", made: null, withoutReview: true };
  // (a) a closing round.
  const a = prompts.collectedLeaveLine("Work review 1", 2, [work, closing]);
  assert.ok(a.includes("raised no counted issue in cycle 2"), a);
  assert.ok(!a.includes("raised none in cycle 2"), a);
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [work]), "Work review 1 accepted 1 issue (W1-R1-1, cycle 1) and raised none in cycle 2; Interloq returns to planning to carry it out.");
  const reviewedMade: CollectedIssue = { id: "W1-R1-2" as IssueId, round: 1, scope: "trivial", made: 1, withoutReview: false };
  const unreviewedMade: CollectedIssue = { id: "W1-R1-3" as IssueId, round: 1, scope: "records", made: 1, withoutReview: true };
  // (b) every made correction made without review.
  const b = prompts.collectedLeaveLine("Work review 1", 3, [work], [unreviewedMade]);
  assert.ok(b.includes("The correction of W1-R1-3, cycle 1 was made in place without review."), b);
  assert.ok(!b.includes("reviewed."), b);
  // (c) mixed.
  const c = prompts.collectedLeaveLine("Work review 1", 3, [work], [reviewedMade, unreviewedMade], 3);
  assert.ok(c.includes("The correction of W1-R1-2, cycle 1 was already made in place and reviewed."), c);
  assert.ok(c.includes("The correction of W1-R1-3, cycle 1 was made in place without review."), c);
  // (d) every made correction reviewed: today's text.
  assert.equal(
    prompts.collectedLeaveLine("Work review 1", 3, [work], [reviewedMade], 3),
    "Work review 1 accepted 1 issue (W1-R1-1, cycle 1) and raised none in cycle 3; Interloq returns to planning to carry it out. The correction of W1-R1-2, cycle 1 was already made in place and reviewed.",
  );
  // (e) W2-R2-1: a correction made at cycle 1's end whose next review was never received is made in place and not reviewed.
  assert.equal(
    prompts.collectedLeaveLine("Work review 1", 3, [work], [reviewedMade], 1),
    "Work review 1 accepted 1 issue (W1-R1-1, cycle 1) and raised none in cycle 3; Interloq returns to planning to carry it out. The correction of W1-R1-2, cycle 1 was made in place and not reviewed.",
  );
});
