// Issue #267: the lines a collecting code review ends with name every accepted issue with the cycle it was accepted in.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const one: CollectedIssue = { id: "W1-R1-S1-1" as IssueId, round: 1, scope: "work" };

test("the leave line names the issue, its cycle and the return to planning, as the requirements' example", () => {
  assert.equal(prompts.collectedLeaveLine("Work review 1", 2, [one]), "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) and raised none in cycle 2; Interloq returns to planning to carry it out.");
  assert.equal(
    prompts.recordsAmendedLine("Work review 1", 2, [{ ...one, scope: "records" }]),
    "Work review 1 accepted 1 issue (W1-R1-S1-1, cycle 1) whose corrections change only the execution's report, and raised none in cycle 2; Interloq recorded the amendment and goes on without a new plan.",
  );
});

test("both lines (property) name every issue's id with its cycle, the count and the ending cycle", () => {
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }), scope: fc.constantFrom("work" as const, "records" as const) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), fc.integer({ min: 1, max: 9 }), (raw, ending) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope }));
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
    prompts.correctionsWithdrawnLine("Work review 1", [{ ...one, scope: "records" }]),
    "Work review 1: the correction of W1-R1-S1-1 (cycle 1) was withdrawn before the amendment, so Interloq did not record it.",
  );
  const issue = fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: 6 }) });
  fc.assert(
    fc.property(fc.uniqueArray(issue, { minLength: 1, maxLength: 6, selector: (i) => i.n }), (raw) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records" }));
      const line = prompts.correctionsWithdrawnLine("Work review 1", issues);
      for (const i of issues) assert.match(line, new RegExp(`${i.id}[^;)]*cycle ${i.round}\\b`), line);
      assert.ok(line.includes(issues.length === 1 ? "was withdrawn" : "were withdrawn"), line);
    }),
    { numRuns: 300 },
  );
});
