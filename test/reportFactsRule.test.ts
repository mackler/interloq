// Issue #298: a step that asks the execution's report to record facts as evidence of its work lets the code review
// raise the report's omissions. The plan writer's rule and the plan review's criterion come from one sentence, beside
// REPORT_INVENTORY_RULE, tested together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { EARLIER_ROOT, TEST_ROOT } from "./helpers.ts";

const checks: S.StepChecks = Result.getOrThrow(S.stepChecksOf({ checkCommands: [], suiteCommand: "npm test", endToEndCommand: null }));

test("the sentence names facts recorded as evidence and their remedy; the rule and the criterion are built from it", () => {
  assert.ok(prompts.REPORT_FACTS_SENTENCE.length > 0);
  assert.ok(prompts.REPORT_FACTS_SENTENCE.includes("record facts"));
  assert.ok(prompts.REPORT_FACTS_SENTENCE.includes("as evidence"));
  assert.ok(prompts.REPORT_FACTS_SENTENCE.includes("the project's files, its tests or its named checks"));
  for (const built of [prompts.REPORT_FACTS_RULE, prompts.REPORT_FACTS_REVIEW_CRITERION]) {
    assert.ok(built.includes(prompts.REPORT_FACTS_SENTENCE) && built.length > prompts.REPORT_FACTS_SENTENCE.length);
  }
  assert.ok(prompts.REPORT_FACTS_REVIEW_CRITERION.startsWith("Raise an issue for a remaining step that"));
});

test("every plan-writing prompt carries the facts rule, and the execution prompt does not", () => {
  assert.ok(prompts.REPORT_FACTS_RULE.length > 0);
  const plans = {
    initialPlanPrompt: prompts.initialPlanPrompt(TEST_ROOT, "t", true, checks),
    planApplyDecisionsPrompt: prompts.planApplyDecisionsPrompt(TEST_ROOT, checks),
    planRespondPrompt: prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks),
    revisePlanAfterExecutionPrompt: prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", true, 1, { _tag: "ExecutionEnded", stop: null, workReview: "converged" }, checks),
    earlierPlanPrompt: prompts.earlierPlanPrompt(TEST_ROOT, "t", true, EARLIER_ROOT, checks),
    planAfterVerdictPrompt: prompts.planAfterVerdictPrompt(TEST_ROOT, "t", false, 1, { _tag: "FirstPlan" }, checks),
  };
  for (const [name, text] of Object.entries(plans)) assert.ok(text.includes(prompts.REPORT_FACTS_RULE), name);
  assert.ok(!prompts.executePrompt(TEST_ROOT, "t", true, checks).includes(prompts.REPORT_FACTS_RULE));
});

test("the plan review's first round carries the facts rule and criterion; a continued later round neither", () => {
  assert.ok(prompts.REPORT_FACTS_RULE.length > 0 && prompts.REPORT_FACTS_REVIEW_CRITERION.length > 0);
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  assert.ok(first.includes(prompts.REPORT_FACTS_RULE) && first.includes(prompts.REPORT_FACTS_REVIEW_CRITERION));
  const fresh = prompts.planReviewPrompt(TEST_ROOT, 1, 3, false, checks, "new");
  assert.ok(fresh.includes(prompts.REPORT_FACTS_RULE) && fresh.includes(prompts.REPORT_FACTS_REVIEW_CRITERION), "a new thread's first round");
  const later = prompts.planReviewPrompt(TEST_ROOT, 1, 2, false, checks, "continued");
  assert.ok(!later.includes(prompts.REPORT_FACTS_RULE) && !later.includes(prompts.REPORT_FACTS_REVIEW_CRITERION));
});

test("in the plan review's first round the facts rule and criterion stand in the code-step group, after the inventory's", () => {
  assert.ok(prompts.REPORT_FACTS_RULE.length > 0 && prompts.REPORT_FACTS_REVIEW_CRITERION.length > 0);
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  const codeHeading = first.indexOf("The plan writer was given this rule on how a code step is developed:");
  const rule = first.indexOf(prompts.REPORT_FACTS_RULE, codeHeading);
  const inventoryRule = first.indexOf(prompts.REPORT_INVENTORY_RULE, codeHeading);
  const testFirstCriterion = first.indexOf(prompts.TEST_FIRST_REVIEW_CRITERION, codeHeading);
  assert.ok(codeHeading >= 0 && rule > inventoryRule && inventoryRule > codeHeading && rule < testFirstCriterion, first);
  const criterion = first.indexOf(prompts.REPORT_FACTS_REVIEW_CRITERION, codeHeading);
  const inventoryCriterion = first.indexOf(prompts.REPORT_INVENTORY_REVIEW_CRITERION, codeHeading);
  const questionsHeading = first.indexOf("The plan writer was given this rule on its questions to the user:");
  assert.ok(inventoryCriterion >= 0 && criterion > inventoryCriterion && criterion < questionsHeading, first);
  const commitHeading = first.indexOf("The plan writer was given this rule on committing the run's changes:");
  const commitGroup = first.slice(commitHeading, first.indexOf(prompts.COMMIT_STEP_REVIEW_CRITERION, commitHeading));
  assert.ok(!commitGroup.includes(prompts.REPORT_FACTS_RULE) && !commitGroup.includes(prompts.REPORT_FACTS_REVIEW_CRITERION), commitGroup);
});
