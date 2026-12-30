// Issue #294: a check over an open set of code forms cannot be met. One statement of the rule reaches the plan writer,
// the plan review, the question list's concerns and the requirements review; these tests derive every expectation from
// its constants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { EARLIER_ROOT, TEST_ROOT } from "./helpers.ts";

const checks: S.StepChecks = Result.getOrThrow(S.stepChecksOf({ checkCommands: [], suiteCommand: "npm test", endToEndCommand: null }));

test("(a) the sentence carries the closed-set phrase; the rule and the criterion are built from it", () => {
  for (const c of [prompts.CLOSED_SET_PHRASE, prompts.CLOSED_CHECK_SENTENCE, prompts.CLOSED_CHECK_PROPERTY_SENTENCE, prompts.CLOSED_CHECK_RULE, prompts.CLOSED_CHECK_REVIEW_CRITERION]) {
    assert.ok(c.length > 0);
  }
  assert.ok(prompts.CLOSED_CHECK_SENTENCE.includes(prompts.CLOSED_SET_PHRASE));
  assert.ok(prompts.CLOSED_CHECK_RULE.includes(prompts.CLOSED_CHECK_SENTENCE) && prompts.CLOSED_CHECK_RULE.includes(prompts.CLOSED_CHECK_PROPERTY_SENTENCE));
  assert.ok(prompts.CLOSED_CHECK_REVIEW_CRITERION.includes(prompts.CLOSED_CHECK_SENTENCE) && prompts.CLOSED_CHECK_REVIEW_CRITERION.includes(prompts.CLOSED_SET_PHRASE));
  assert.ok(prompts.CLOSED_CHECK_REVIEW_CRITERION.startsWith("Raise an issue for a remaining step that"));
  assert.ok(prompts.CLOSED_CHECK_PROPERTY_SENTENCE.includes("property test") && prompts.CLOSED_CHECK_PROPERTY_SENTENCE.includes("oracle"));
});

test("(b) every plan-writing prompt carries the closed-check rule, and the execution prompt does not", () => {
  assert.ok(prompts.CLOSED_CHECK_RULE.length > 0);
  const plans = {
    initialPlanPrompt: prompts.initialPlanPrompt(TEST_ROOT, "t", true, checks),
    planApplyDecisionsPrompt: prompts.planApplyDecisionsPrompt(TEST_ROOT, checks),
    planRespondPrompt: prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks),
    revisePlanAfterExecutionPrompt: prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", true, 1, { _tag: "ExecutionEnded", stop: null, workReview: "converged" }, checks),
    earlierPlanPrompt: prompts.earlierPlanPrompt(TEST_ROOT, "t", true, EARLIER_ROOT, checks),
    planAfterVerdictPrompt: prompts.planAfterVerdictPrompt(TEST_ROOT, "t", false, 1, { _tag: "FirstPlan" }, checks),
  };
  for (const [name, text] of Object.entries(plans)) assert.ok(text.includes(prompts.CLOSED_CHECK_RULE), name);
  assert.ok(!prompts.executePrompt(TEST_ROOT, "t", true, checks).includes(prompts.CLOSED_CHECK_RULE));
});

test("(c) the plan review's first round carries the rule and the criterion; a continued later round neither", () => {
  assert.ok(prompts.CLOSED_CHECK_RULE.length > 0 && prompts.CLOSED_CHECK_REVIEW_CRITERION.length > 0);
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  assert.ok(first.includes(prompts.CLOSED_CHECK_RULE) && first.includes(prompts.CLOSED_CHECK_REVIEW_CRITERION));
  const fresh = prompts.planReviewPrompt(TEST_ROOT, 1, 3, false, checks, "new");
  assert.ok(fresh.includes(prompts.CLOSED_CHECK_RULE) && fresh.includes(prompts.CLOSED_CHECK_REVIEW_CRITERION), "a new thread's first round");
  const later = prompts.planReviewPrompt(TEST_ROOT, 1, 2, false, checks, "continued");
  assert.ok(!later.includes(prompts.CLOSED_CHECK_RULE) && !later.includes(prompts.CLOSED_CHECK_REVIEW_CRITERION));
});

test("(d) in the plan review's first round the rule and criterion stand in the code-step group, after the facts'", () => {
  assert.ok(prompts.CLOSED_CHECK_RULE.length > 0 && prompts.CLOSED_CHECK_REVIEW_CRITERION.length > 0);
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  const codeHeading = first.indexOf("The plan writer was given this rule on how a code step is developed:");
  const rule = first.indexOf(prompts.CLOSED_CHECK_RULE, codeHeading);
  const factsRule = first.indexOf(prompts.REPORT_FACTS_RULE, codeHeading);
  const criterion = first.indexOf(prompts.CLOSED_CHECK_REVIEW_CRITERION, codeHeading);
  const factsCriterion = first.indexOf(prompts.REPORT_FACTS_REVIEW_CRITERION, codeHeading);
  const questionsHeading = first.indexOf("The plan writer was given this rule on its questions to the user:");
  assert.ok(codeHeading >= 0 && factsRule > codeHeading && rule > factsRule && rule < criterion, first);
  assert.ok(factsCriterion >= 0 && criterion > factsCriterion && criterion < questionsHeading, first);
  const commitHeading = first.indexOf("The plan writer was given this rule on committing the run's changes:");
  const commitGroup = first.slice(commitHeading, first.indexOf(prompts.COMMIT_STEP_REVIEW_CRITERION, commitHeading));
  assert.ok(!commitGroup.includes(prompts.CLOSED_CHECK_RULE) && !commitGroup.includes(prompts.CLOSED_CHECK_REVIEW_CRITERION), commitGroup);
});

test("(e) the question list's concerns carry the closed-check concern, for its writer and its reviewer", () => {
  assert.ok(prompts.CLOSED_CHECK_CONCERN.length > 0);
  assert.ok(prompts.TASK_CONCERNS.includes(prompts.CLOSED_CHECK_CONCERN));
  assert.ok(prompts.CLOSED_CHECK_CONCERN.includes(prompts.CLOSED_SET_PHRASE));
  assert.ok(prompts.taskConcernsText().includes(prompts.CLOSED_CHECK_CONCERN));
  assert.ok(prompts.TASK_INVESTIGATION.includes(prompts.CLOSED_CHECK_CONCERN));
  assert.ok(prompts.questionReviewPrompt(TEST_ROOT, 1, "continued").includes(prompts.CLOSED_CHECK_CONCERN));
});

test("(f) the requirements review's first round carries the closed-check criterion; a continued later round does not", () => {
  const criterion = prompts.CLOSED_CHECK_REQUIREMENTS_CRITERION;
  assert.ok(criterion.length > 0);
  assert.ok(criterion.includes(prompts.CLOSED_CHECK_SENTENCE) && criterion.includes(prompts.CLOSED_SET_PHRASE));
  for (const [round, thread] of [[1, "continued"], [3, "new"]] as const) {
    const text = prompts.requirementsReviewPrompt(TEST_ROOT, round, thread);
    const raise = text.indexOf("Raise an issue when:");
    assert.ok(raise >= 0 && text.indexOf(criterion) > raise, `round ${round}, ${thread}`);
  }
  assert.ok(!prompts.requirementsReviewPrompt(TEST_ROOT, 2, "continued").includes(criterion));
});
