import assert from "node:assert/strict";
import { test } from "node:test";
import * as prompts from "../src/prompts.ts";
import { NO_STEP_CHECKS } from "../src/schema.ts";
import { TEST_ROOT } from "./helpers.ts";

// Issue #252, S1: the plan review and the code review demand every defect in one review, in their first and later
// cycles, from one source; no other review carries the demand.

const plan = (round: number, thread: "continued" | "new"): string => prompts.planReviewPrompt(TEST_ROOT, 1, round, false, NO_STEP_CHECKS, thread);
const work = (round: number, thread: "continued" | "new"): string => prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, { _tag: "Whole" }, null);

test("S1: the plan review's first round and a new thread carry the plan's completeness demand", () => {
  for (const text of [plan(1, "continued"), plan(2, "new")]) assert.ok(text.includes(prompts.completenessDemand("plan")));
});

test("S1: the plan review's later round in its thread carries the later-cycle text", () => {
  assert.ok(plan(2, "continued").includes(prompts.laterCycleCompleteness("plan")));
});

test("S1: the code review's first round and a new thread carry the work's demand and the accepted-not-repeated rule", () => {
  for (const text of [work(1, "continued"), work(2, "new")]) {
    assert.ok(text.includes(prompts.completenessDemand("work")));
    assert.ok(text.includes(prompts.WORK_ACCEPTED_NOT_REPEATED));
  }
});

test("S1: the code review's later round carries the later-cycle text, which names the accepted-not-repeated rule", () => {
  const later = work(2, "continued");
  assert.ok(later.includes(prompts.laterCycleCompleteness("work")));
  assert.ok(prompts.laterCycleCompleteness("work").includes(prompts.WORK_ACCEPTED_NOT_REPEATED));
  assert.ok(!prompts.laterCycleCompleteness("plan").includes(prompts.WORK_ACCEPTED_NOT_REPEATED));
});

test("S1: both kinds state the same cost of a defect left for later", () => {
  for (const kind of ["plan", "work"] as const) assert.ok(prompts.completenessDemand(kind).includes(prompts.DEFECT_LEFT_COST));
  assert.notEqual(prompts.completenessDemand("plan"), prompts.completenessDemand("work"));
});

test("S1: the later-cycle text names the two re-raises the log rules allow", () => {
  for (const kind of ["plan", "work"] as const) {
    const text = prompts.laterCycleCompleteness(kind);
    assert.match(text, /clarification/);
    assert.match(text, /specific error/);
  }
});

test("S1: the question list's, the terms' and the verdict's reviews carry none of it", () => {
  const texts = [
    prompts.questionReviewPrompt(TEST_ROOT, 1, "continued"),
    prompts.questionReviewPrompt(TEST_ROOT, 2, "continued"),
    prompts.termsReviewPrompt(TEST_ROOT, 1, "continued"),
    prompts.termsReviewPrompt(TEST_ROOT, 2, "continued"),
    prompts.verdictReviewPrompt(TEST_ROOT, 1, 1, false, "continued"),
    prompts.verdictReviewPrompt(TEST_ROOT, 1, 2, false, "continued"),
  ];
  for (const text of texts) {
    assert.ok(!text.includes(prompts.DEFECT_LEFT_COST));
    assert.ok(!text.includes(prompts.laterCycleCompleteness("plan")));
    assert.ok(!text.includes(prompts.WORK_ACCEPTED_NOT_REPEATED));
  }
});

// Issue #269, S13 (W1-R1-1): the rule against raising an accepted issue again holds for the corrections not made in
// place, and the corrections made in place, named by the cycle's note, may be raised again under their ids.
import fc from "fast-check";

test("S13: every code-review prompt says the rule concerns an accepted issue whose correction has not been made in place", () => {
  const step: prompts.ReviewPart = { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "t", record: null }] };
  for (const part of [{ _tag: "Whole" } as const, step]) {
    const at = (round: number, thread: "continued" | "new") => prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null);
    for (const text of [at(1, "continued"), at(2, "continued"), at(2, "new")]) assert.match(text, /whose correction has not been made in place/);
    assert.match(at(2, "continued"), /correction made in place may also be raised again under its id/);
  }
});

test("S13 (property): madeInPlaceExemption names every id with the cycle at whose end it was made", () => {
  fc.assert(
    fc.property(fc.uniqueArray(fc.record({ id: fc.stringMatching(/^W1-R[1-9]-S[1-9]-[1-9]$/), round: fc.integer({ min: 1, max: 9 }) }), { selector: (m) => m.id, minLength: 1, maxLength: 4 }), (made) => {
      const text = prompts.madeInPlaceExemption(made);
      for (const m of made) assert.ok(text.includes(`${m.id} (made at the end of cycle ${m.round})`), text);
    }),
    { numRuns: 100 },
  );
});

// Issue #269, S22 (W2-R1-S13-1): a later round in a new thread carries the clause that a correction made in place may be raised again.
test("S22: the made-in-place reraise clause is in every later round of the code review, continued or new thread, once, and not in round 1", () => {
  const step: prompts.ReviewPart = { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "t", record: null }] };
  const count = (text: string): number => text.split(prompts.MADE_IN_PLACE_RERAISE).length - 1;
  for (const part of [{ _tag: "Whole" } as const, step]) {
    const at = (round: number, thread: "continued" | "new") => prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null);
    assert.equal(count(at(2, "new")), 1, part._tag);
    assert.equal(count(at(2, "continued")), 1, part._tag);
    assert.equal(count(at(1, "continued")), 0, part._tag);
    assert.equal(count(at(1, "new")), 0, part._tag);
  }
});
