// Issue #273: the batch lines and the rail's batch line name every correction by whether the next cycle reviews it;
// W2-R2-1: each says only what has happened when it is written.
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

// Work review 2 of the run of 20 Dec 2026 of issue #267 (W2-R2-1): the lines written before a batch say only what is
// scheduled; none claims a correction made or reviewed.
const CLAIMS = ["reviews them", "reviews it", "reviewed by", "were made", "was made"];
test("every batch line names each id, schedules the review of each reviewed id by the next cycle, and claims nothing made or reviewed", () => {
  fc.assert(
    fc.property(batches, ([round, raw]) => {
      const issues = raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records", made: null, withoutReview: i.withoutReview }));
      const batch = prompts.batchOf(round, issues);
      assert.deepEqual([...batch.reviewed].sort(), issues.filter((i) => !i.withoutReview).map((i) => i.id).sort());
      assert.deepEqual([...batch.withoutReview].sort(), issues.filter((i) => i.withoutReview).map((i) => i.id).sort());
      const lines = [prompts.recordsAmendedLine("Work review 1", round, issues), prompts.correctingInPlaceLine("Work review 1", round, issues)];
      for (const line of lines) {
        for (const i of issues) assert.ok(line.includes(i.id), line);
        for (const claim of CLAIMS) assert.ok(!line.includes(claim), `${claim}: ${line}`);
        assert.equal(line.includes("no further cycle"), batch.reviewed.length === 0, line);
        // Issue #300: the next cycle reviews the batch alone, in one request, exactly where some correction is reviewed.
        assert.equal(line.includes("alone, in one request"), batch.reviewed.length > 0, line);
        if (batch.reviewed.length === 0) assert.doesNotMatch(line, cycle(round + 1), line);
        else if (batch.withoutReview.length === 0) assert.match(line, new RegExp(`cycle ${round + 1} is to review (it|them) alone, in one request\\.$`), line);
        else {
          assert.ok(line.includes(`cycle ${round + 1} is to review ${batch.reviewed.join(", ")} alone, in one request, and ${batch.withoutReview.join(", ")} ${batch.withoutReview.length === 1 ? "is" : "are"} to be made without review.`), line);
        }
        const closing = issues.some((i) => i.round === round && i.withoutReview);
        assert.equal(line.includes(`raised none in cycle ${round}`), !closing, line);
        assert.equal(line.includes(`raised no counted issue in cycle ${round}`), closing, line);
      }
      const made = issues.map((i) => ({ ...i, made: round }));
      const converged = prompts.madeInPlaceConvergedLine("Work review 1", round, made);
      assert.equal(converged.includes(`raised none in cycle ${round}`), !issues.some((i) => i.round === round && i.withoutReview), converged);
    }),
    { numRuns: 300 },
  );
});

// W2-R2-1: the line after a batch names every correction made and every one not made, and claims no review.
const outcomes = fc.integer({ min: 1, max: 9 }).chain((round) =>
  fc.uniqueArray(fc.record({ n: fc.integer({ min: 1, max: 30 }), made: fc.boolean() }), { minLength: 1, maxLength: 6, selector: (i) => i.n }).map((ids): prompts.BatchOutcome => ({
    round,
    made: ids.filter((i) => i.made).map((i) => `W1-R${round}-${i.n}`),
    notMade: ids.filter((i) => !i.made).map((i) => `W1-R${round}-${i.n}`),
  })),
);
test("batchMadeLine names every id made and every id not made, and claims no review", () => {
  fc.assert(
    fc.property(outcomes, (outcome) => {
      const line = prompts.batchMadeLine("Work review 1", outcome);
      for (const id of [...outcome.made, ...outcome.notMade]) assert.match(line, new RegExp(`${id}\\b`), line);
      assert.equal(line.includes("left for planning"), outcome.notMade.length > 0, line);
      assert.ok(!line.slice("Work review 1".length).includes("review"), line);
    }),
    { numRuns: 300 },
  );
});

// W2-R2-1: the rail's line asserts only the state the events established.
const shown: fc.Arbitrary<prompts.BatchShown> = fc.tuple(batches, outcomes, fc.integer({ min: 0, max: 6 }), fc.boolean()).map(([[round, raw], outcome, which, ended]) => {
  const batch = prompts.batchOf(round, raw.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: "records", made: null, withoutReview: i.withoutReview })));
  const reviews = ["pending", "reviewed", "notReviewed", "none"] as const;
  return which === 0 ? { _tag: "Scheduled", batch, ended } : which === 1 ? { _tag: "Legacy", batch } : { _tag: "Made", batch, outcome: { ...outcome, round }, review: reviews[(which - 2) % 4]! };
});
test("the rail line claims a review only where the next cycle's review was received, and not completed only for an ended scheduled batch", () => {
  fc.assert(
    fc.property(shown, (s) => {
      const rail = prompts.batchRailLine(s);
      assert.equal(rail.includes("reviewed alone by cycle"), s._tag === "Made" && s.review === "reviewed", rail);
      // Issue #300: a batch the next cycle is to review says it reviews the batch alone, a batch with nothing made included.
      assert.equal(rail.includes("is to review the batch alone"), s._tag === "Made" && s.review === "pending", rail);
      assert.equal(rail.includes("not completed"), s._tag === "Scheduled" && s.ended, rail);
      assert.equal(rail.includes("left for planning"), s._tag === "Made" && s.outcome.notMade.length > 0, rail);
      if (s._tag !== "Made") assert.ok(!/\bmade in place\b/.test(rail.replace("to be made in place", "")), rail);
    }),
    { numRuns: 300 },
  );
});

test("the rail line's texts", () => {
  const batch: prompts.BatchCase = { round: 2, reviewed: ["A", "B"], withoutReview: ["C"] };
  const all: prompts.BatchCase = { round: 2, reviewed: ["A"], withoutReview: [] };
  assert.equal(prompts.batchRailLine({ _tag: "Scheduled", batch: all, ended: false }), "Making corrections in place after cycle 2.");
  assert.equal(prompts.batchRailLine({ _tag: "Scheduled", batch: all, ended: true }), "Corrections in place after cycle 2 were not completed.");
  assert.equal(prompts.batchRailLine({ _tag: "Legacy", batch: all }), "Corrections to be made in place after cycle 2.");
  const outcome: prompts.BatchOutcome = { round: 2, made: ["A"], notMade: [] };
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: all, outcome, review: "pending" }), "1 correction made in place after cycle 2; cycle 3 is to review the batch alone.");
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: all, outcome, review: "reviewed" }), "1 correction made in place after cycle 2; the batch reviewed alone by cycle 3.");
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: all, outcome, review: "notReviewed" }), "1 correction made in place after cycle 2; not reviewed, since the review ended before cycle 3.");
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: { round: 2, reviewed: [], withoutReview: ["A"] }, outcome, review: "none" }), "1 correction made in place after cycle 2; made without review.");
  assert.equal(
    prompts.batchRailLine({ _tag: "Made", batch, outcome: { round: 2, made: ["A", "C"], notMade: ["B"] }, review: "reviewed" }),
    "2 corrections made in place after cycle 2, 1 could not be made and was left for planning; the batch reviewed alone by cycle 3, 1 made without review.",
  );
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: all, outcome: { round: 2, made: [], notMade: ["A"] }, review: "none" }), "No correction could be made in place after cycle 2; 1 was left for planning.");
  // Issue #300: a batch whose trivial corrections were all reported not made is still reviewed alone by the next cycle.
  assert.equal(prompts.batchRailLine({ _tag: "Made", batch: all, outcome: { round: 2, made: [], notMade: ["A"] }, review: "pending" }), "No correction could be made in place after cycle 2; 1 was left for planning; cycle 3 is to review the batch alone.");
});

// Issue #273, W1-R1-1-2 and W1-R5-1: the leave line's ending clause and made clause follow each correction's flag.
test("the leave line says raised none exactly where no correction of its cycle was made without review, and calls a made correction reviewed only where a later cycle reviewed it", () => {
  const entry = fc.record({ n: fc.integer({ min: 1, max: 99 }), round: fc.integer({ min: 1, max: 5 }), withoutReview: fc.boolean(), scope: fc.constantFrom<CollectedIssue["scope"]>("records", "trivial", "work") });
  fc.assert(
    fc.property(fc.uniqueArray(entry, { minLength: 1, maxLength: 5, selector: (i) => i.n }), fc.uniqueArray(entry, { maxLength: 5, selector: (i) => i.n }), fc.integer({ min: 1, max: 6 }), fc.integer({ min: 0, max: 7 }), (rawIssues, rawMade, round, reviewedThrough) => {
      const issues = rawIssues.map((i): CollectedIssue => ({ id: `W1-R${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: null, withoutReview: i.withoutReview }));
      const made = rawMade.map((i): CollectedIssue => ({ id: `W1-M${i.round}-${i.n}` as IssueId, round: i.round, scope: i.scope, made: i.round, withoutReview: i.withoutReview }));
      const line = prompts.collectedLeaveLine("Work review 1", round, issues, made, reviewedThrough);
      const closing = issues.some((i) => i.round === round && i.withoutReview);
      assert.equal(line.includes(`raised none in cycle ${round}`), !closing, line);
      assert.equal(line.includes(`raised no counted issue in cycle ${round}`), closing, line);
      const reviewedSentence = line.split(/(?<=\.) /).find((s) => s.includes("already made in place and reviewed")) ?? "";
      // W2-R2-1: a made correction is called reviewed iff a later cycle's review was received and it was not made without review.
      const notReviewedSentence = line.split(/(?<=\.) /).find((s) => s.includes("made in place and not reviewed")) ?? "";
      for (const m of made) {
        const reviewed = !m.withoutReview && m.made! < reviewedThrough;
        assert.equal(new RegExp(`${m.id}\\b`).test(reviewedSentence), reviewed, line);
        assert.equal(new RegExp(`${m.id}\\b`).test(notReviewedSentence), !m.withoutReview && !reviewed, line);
      }
      const withoutSentence = line.split(/(?<=\.) /).find((s) => s.includes("made in place without review")) ?? "";
      for (const m of made.filter((m) => m.withoutReview)) assert.ok(withoutSentence.includes(m.id), line);
    }),
    { numRuns: 300 },
  );
});

// Issue #300: the line after a batch says whether the next cycle reviews it alone or no further cycle reviews it.
test("batchNextLine names the next cycle exactly where some id made or not made is to be reviewed", () => {
  fc.assert(
    fc.property(outcomes, fc.array(fc.integer({ min: 1, max: 30 })), (outcome, picks) => {
      const all = [...outcome.made, ...outcome.notMade];
      const reviewed = picks.map((i) => all[i % all.length]!).filter((_, i) => i % 2 === 0);
      const line = prompts.batchNextLine("Work review 1", outcome, reviewed);
      const any = all.some((id) => reviewed.includes(id));
      assert.equal(line.includes(`cycle ${outcome.round + 1} is to review this batch alone, in one request.`), any, line);
      assert.equal(line.includes("made without review; no further cycle reviews it"), !any, line);
    }),
    { numRuns: 300 },
  );
});
