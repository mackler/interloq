// Issue #293: the code review judges no step's checks, so every part of it says so, from one source, and no part's
// prompt offers the finding that a step's named or selected check was not run or not reported.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as prompts from "../src/prompts.ts";
import { TEST_ROOT } from "./helpers.ts";

const stage: prompts.ReviewPart = { _tag: "Stage", number: 1, title: "the work", steps: [{ id: "S1", label: "Change a.txt", text: "Change a.txt. Check: `npm run test:unit`.", record: null }] };
const parts: readonly prompts.ReviewPart[] = [{ _tag: "Whole" }, stage];
const occurrences = (text: string, sentence: string): number => text.split(sentence).length - 1;

test("(a) both scope rules carry the sentence that step checks are not judged", () => {
  assert.ok(prompts.correctionScopeReviewRule.includes(prompts.STEP_CHECKS_NOT_JUDGED));
  assert.ok(prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.STEP_CHECKS_NOT_JUDGED));
});

test("(b) every part of the code review states it once and, without it, offers no check finding", () => {
  for (const part of parts) for (const [round, thread] of [[1, "continued"], [2, "new"]] as const) for (const detail of ["embedded", "byReference"] as const) {
    const text = prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null, detail);
    const label = `${part._tag} round ${round} ${detail}`;
    assert.equal(occurrences(text, prompts.STEP_CHECKS_NOT_JUDGED), 1, label);
    assert.equal(occurrences(text, prompts.STEP_CHECKS_REVIEW_CLAUSE), 1, label);
    const rest = text.split(prompts.STEP_CHECKS_NOT_JUDGED).join("").split(prompts.STEP_CHECKS_REVIEW_CLAUSE).join("");
    assert.ok(!rest.includes('"check"'), label);
    assert.doesNotMatch(rest, /check[^.]*\bnot (run|reported)\b/i, label);
  }
});

test("(c) Codex is told to state no effect on the work for such an issue raised anyway", () => {
  assert.ok(prompts.STEP_CHECKS_REVIEW_CLAUSE.includes('state its work_effect as { "kind": "none" }'));
  assert.ok(prompts.correctionScopeReviewRule.includes(prompts.STEP_CHECKS_REVIEW_CLAUSE));
});

test("(d) the response rule carries the response clause alone, and the review rule the review clause alone", () => {
  assert.ok(prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.STEP_CHECKS_RESPONSE_CLAUSE));
  assert.ok(!prompts.CORRECTION_SCOPE_RESPONSE_RULE.includes(prompts.STEP_CHECKS_REVIEW_CLAUSE));
  assert.ok(!prompts.correctionScopeReviewRule.includes(prompts.STEP_CHECKS_RESPONSE_CLAUSE));
});
