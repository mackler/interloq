// Issue #273: the batch lines and the rail's batch line name every correction by whether the next cycle reviews it.
import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import type { CollectedIssue } from "../src/correctionScope.ts";
import * as prompts from "../src/prompts.ts";
import type { IssueId } from "../src/round.ts";

const batches = fc.integer({ min: 1, max: 9 }).chain((round) =>
  fc.tuple(
    fc.constant(round),
    fc.uniqueArray(fc.record({ n: fc.integer({ min: 1, max: 9 }), round: fc.integer({ min: 1, max: round }), withoutReview: fc.boolean() }), { minLength: 1, maxLength: 6, selector: (i) => i.n }),
  ),
);
const cycle = (n: number): RegExp => new RegExp(`cycle ${n}\\b`);

test("every batch line names each reviewed id as reviewed by the next cycle and each other id as made without review", () => {
  fc.assert(
    fc.property(batches, ([round, raw]) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records", made: null, withoutReview: i.withoutReview }));
      const batch = prompts.batchOf(round, issues);
      assert.deepEqual([...batch.reviewed].sort(), issues.filter((i) => !i.withoutReview).map((i) => i.id).sort());
      assert.deepEqual([...batch.withoutReview].sort(), issues.filter((i) => i.withoutReview).map((i) => i.id).sort());
      const lines = [prompts.recordsAmendedLine("Work review 1", round, issues), prompts.correctingInPlaceLine("Work review 1", round, issues)];
      for (const line of lines) {
        for (const i of issues) assert.ok(line.includes(i.id), line);
        assert.equal(line.includes("no further cycle"), batch.reviewed.length === 0, line);
        if (batch.reviewed.length === 0) assert.doesNotMatch(line, cycle(round + 1), line);
        else if (batch.withoutReview.length === 0) assert.match(line, new RegExp(`cycle ${round + 1} reviews (it|them)\\.$`), line);
        else {
          assert.ok(line.includes(`cycle ${round + 1} reviews ${batch.reviewed.join(", ")}, and ${batch.withoutReview.join(", ")} ${batch.withoutReview.length === 1 ? "is" : "are"} made without review.`), line);
        }
        const closing = issues.some((i) => i.round === round && i.withoutReview);
        assert.equal(line.includes(`raised none in cycle ${round}`), !closing, line);
        assert.equal(line.includes(`raised no counted issue in cycle ${round}`), closing, line);
      }
      const made = issues.map((i) => ({ ...i, made: round }));
      const converged = prompts.madeInPlaceConvergedLine("Work review 1", round, made);
      assert.equal(converged.includes(`raised none in cycle ${round}`), !issues.some((i) => i.round === round && i.withoutReview), converged);
      const rail = prompts.batchRailLine(batch);
      assert.equal(rail.includes("no further cycle"), batch.reviewed.length === 0, rail);
      if (batch.reviewed.length === 0) assert.doesNotMatch(rail, cycle(round + 1), rail);
      else assert.match(rail, cycle(round + 1), rail);
      if (batch.reviewed.length > 0 && batch.withoutReview.length > 0) assert.ok(rail.includes(`${batch.reviewed.length} reviewed by cycle ${round + 1}, ${batch.withoutReview.length} made without review`), rail);
    }),
    { numRuns: 300 },
  );
});

test("the rail line's three texts", () => {
  assert.equal(prompts.batchRailLine({ round: 2, reviewed: ["A"], withoutReview: [] }), "Corrections made in place; reviewed by cycle 3.");
  assert.equal(prompts.batchRailLine({ round: 2, reviewed: [], withoutReview: ["A"] }), "Corrections made in place without review; no further cycle.");
  assert.equal(prompts.batchRailLine({ round: 2, reviewed: ["A", "B"], withoutReview: ["C"] }), "Corrections made in place: 2 reviewed by cycle 3, 1 made without review.");
});

// Issue #273, W1-R1-1-2 and W1-R5-1: the leave line's ending clause and made clause follow each correction's flag.
test("the leave line says raised none exactly where no correction of its cycle was made without review, and never calls one made without review reviewed", () => {
  const entry = fc.record({ n: fc.integer({ min: 1, max: 99 }), round: fc.integer({ min: 1, max: 5 }), withoutReview: fc.boolean(), scope: fc.constantFrom<CollectedIssue["scope"]>("records", "check", "trivial", "work") });
  fc.assert(
    fc.property(fc.uniqueArray(entry, { minLength: 1, maxLength: 5, selector: (i) => i.n }), fc.uniqueArray(entry, { maxLength: 5, selector: (i) => i.n }), fc.integer({ min: 1, max: 6 }), (rawIssues, rawMade, round) => {
      const issues = rawIssues.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: null, withoutReview: i.withoutReview }));
      const made = rawMade.map((i): CollectedIssue => ({ id: `W1-M${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: i.round, withoutReview: i.withoutReview }));
      const line = prompts.collectedLeaveLine("Work review 1", round, issues, made);
      const closing = issues.some((i) => i.round === round && i.withoutReview);
      assert.equal(line.includes(`raised none in cycle ${round}`), !closing, line);
      assert.equal(line.includes(`raised no counted issue in cycle ${round}`), closing, line);
      const reviewedSentence = line.split(/(?<=\.) /).find((s) => s.includes("already made in place and reviewed")) ?? "";
      for (const m of made) {
        if (m.withoutReview) assert.ok(!new RegExp(`${m.id}\\b`).test(reviewedSentence), line);
        else assert.ok(reviewedSentence.includes(m.id), line);
      }
      const withoutSentence = line.split(/(?<=\.) /).find((s) => s.includes("made in place without review")) ?? "";
      for (const m of made.filter((m) => m.withoutReview)) assert.ok(withoutSentence.includes(m.id), line);
    }),
    { numRuns: 300 },
  );
});
