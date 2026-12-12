// Issue #273: a step that requires the execution's report to hold an exhaustive inventory has no natural end for a
// reviewer. The plan writer's rule and the plan review's criterion come from one sentence, tested together.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { EARLIER_ROOT, TEST_ROOT } from "./helpers.ts";

const checks: S.StepChecks = Result.getOrThrow(S.stepChecksOf({ checkCommands: [], suiteCommand: "npm test", endToEndCommand: null }));

test("the sentence names an exhaustive inventory and the remedy, a command a reviewer can repeat with its expected result", () => {
  assert.ok(prompts.REPORT_INVENTORY_SENTENCE.includes("inventory"));
  assert.ok(prompts.REPORT_INVENTORY_SENTENCE.includes("grep -wn -e dirname -e mv"));
  assert.ok(prompts.REPORT_INVENTORY_RULE.includes(prompts.REPORT_INVENTORY_SENTENCE));
  assert.ok(prompts.REPORT_INVENTORY_REVIEW_CRITERION.includes(prompts.REPORT_INVENTORY_SENTENCE));
  assert.ok(prompts.REPORT_INVENTORY_REVIEW_CRITERION.startsWith("Raise an issue for a remaining step that"));
});

test("every plan-writing prompt carries the rule, and the execution prompt does not", () => {
  const plans = {
    initialPlanPrompt: prompts.initialPlanPrompt(TEST_ROOT, "t", true, checks),
    planApplyDecisionsPrompt: prompts.planApplyDecisionsPrompt(TEST_ROOT, checks),
    planRespondPrompt: prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks),
    revisePlanAfterExecutionPrompt: prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", true, 1, { _tag: "ExecutionEnded", stop: null, workReview: "converged" }, checks),
    earlierPlanPrompt: prompts.earlierPlanPrompt(TEST_ROOT, "t", true, EARLIER_ROOT, checks),
    planAfterVerdictPrompt: prompts.planAfterVerdictPrompt(TEST_ROOT, "t", false, 1, { _tag: "FirstPlan" }, checks),
  };
  assert.ok(prompts.REPORT_INVENTORY_RULE.length > 0);
  for (const [name, text] of Object.entries(plans)) assert.ok(text.includes(prompts.REPORT_INVENTORY_RULE), name);
  assert.ok(!prompts.executePrompt(TEST_ROOT, "t", true, checks).includes(prompts.REPORT_INVENTORY_RULE));
});

test("the plan review's first round carries the rule and the criterion; a later round neither", () => {
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  assert.ok(prompts.REPORT_INVENTORY_REVIEW_CRITERION.length > 0);
  assert.ok(first.includes(prompts.REPORT_INVENTORY_RULE) && first.includes(prompts.REPORT_INVENTORY_REVIEW_CRITERION));
  assert.ok(prompts.planReviewPrompt(TEST_ROOT, 1, 3, false, checks, "new").includes(prompts.REPORT_INVENTORY_REVIEW_CRITERION), "a new thread's first round");
  const later = prompts.planReviewPrompt(TEST_ROOT, 1, 2, false, checks, "continued");
  assert.ok(!later.includes(prompts.REPORT_INVENTORY_RULE) && !later.includes(prompts.REPORT_INVENTORY_REVIEW_CRITERION));
});

// Issue #273, W1-R3-3-1 and W1-R5-3-1: the inventory rule stands beside its criterion under the code-step heading.
test("in the plan review's first round the inventory rule stands under the code-step heading, before its criterion, and not under the commit heading", () => {
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  const codeHeading = first.indexOf("The plan writer was given this rule on how a code step is developed:");
  const commitHeading = first.indexOf("The plan writer was given this rule on committing the run's changes:");
  const rule = first.indexOf(prompts.REPORT_INVENTORY_RULE, codeHeading);
  assert.ok(codeHeading >= 0 && rule > codeHeading && rule < first.indexOf(prompts.REPORT_INVENTORY_REVIEW_CRITERION), first);
  const commitGroup = first.slice(commitHeading, first.indexOf(prompts.COMMIT_STEP_REVIEW_CRITERION, commitHeading));
  assert.ok(!commitGroup.includes(prompts.REPORT_INVENTORY_RULE), commitGroup);
});
