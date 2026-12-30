// Issue #305: a performance bound is set from a measurement, and an unbounded input's complexity is stated. The run of
// #296 set a 500 ms bound with no measurement behind it, and three code reviews measured it again. One statement of the
// rule reaches the plan writer and the plan review's first round; this test derives every expectation from its constants.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Result } from "effect";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import { EARLIER_ROOT, TEST_ROOT } from "./helpers.ts";

const checks: S.StepChecks = Result.getOrThrow(S.stepChecksOf({ checkCommands: [], suiteCommand: "npm test", endToEndCommand: null }));

test("the performance-bound rule and criterion, from one source, in every plan-writing prompt and the plan review's first round", () => {
  const { MEASURED_BOUND_SENTENCE: bound, STATED_COMPLEXITY_SENTENCE: complexity, PERFORMANCE_BOUND_RULE: rule, PERFORMANCE_BOUND_REVIEW_CRITERION: criterion } = prompts;
  // (a) the sentences and what is built from them
  for (const c of [rule, criterion, bound, complexity]) assert.ok(c.length > 0);
  for (const w of ["time or memory bound", "the input", "the margin", "first sub-step"]) assert.ok(bound.includes(w), w);
  for (const w of ["unbounded size", "complexity", "repeated text", "a long field", "many small entries"]) assert.ok(complexity.includes(w), w);
  for (const [name, text] of [["rule", rule], ["criterion", criterion]] as const) {
    assert.ok(text.includes(bound) && text.includes(complexity), name);
    assert.ok(text.length > bound.length + complexity.length, name);
  }
  assert.ok(criterion.startsWith("Raise an issue for a remaining step that"));

  // (b) every plan-writing prompt, and not the execution prompt
  const plans = {
    initialPlanPrompt: prompts.initialPlanPrompt(TEST_ROOT, "t", true, checks),
    planApplyDecisionsPrompt: prompts.planApplyDecisionsPrompt(TEST_ROOT, checks),
    planRespondPrompt: prompts.planRespondPrompt(TEST_ROOT, 1, 1, checks),
    revisePlanAfterExecutionPrompt: prompts.revisePlanAfterExecutionPrompt(TEST_ROOT, "t", true, 1, { _tag: "ExecutionEnded", stop: null, workReview: "converged" }, checks),
    earlierPlanPrompt: prompts.earlierPlanPrompt(TEST_ROOT, "t", true, EARLIER_ROOT, checks),
    planAfterVerdictPrompt: prompts.planAfterVerdictPrompt(TEST_ROOT, "t", false, 1, { _tag: "FirstPlan" }, checks),
  };
  for (const [name, text] of Object.entries(plans)) assert.ok(text.includes(rule), name);
  assert.ok(!prompts.executePrompt(TEST_ROOT, "t", true, checks).includes(rule));

  // (c) the plan review's first round, and a new thread's; not a continued later round
  const first = prompts.planReviewPrompt(TEST_ROOT, 1, 1, false, checks, "continued");
  assert.ok(first.includes(rule) && first.includes(criterion));
  const fresh = prompts.planReviewPrompt(TEST_ROOT, 1, 3, false, checks, "new");
  assert.ok(fresh.includes(rule) && fresh.includes(criterion), "a new thread's first round");
  const later = prompts.planReviewPrompt(TEST_ROOT, 1, 2, false, checks, "continued");
  assert.ok(!later.includes(rule) && !later.includes(criterion));

  // (d) in the code-step group, after the closed-check rule and criterion, and not in the commit-step group
  const codeHeading = first.indexOf("The plan writer was given this rule on how a code step is developed:");
  const closedRule = first.indexOf(prompts.CLOSED_CHECK_RULE, codeHeading);
  const ruleAt = first.indexOf(rule, codeHeading);
  const testFirstCriterion = first.indexOf(prompts.TEST_FIRST_REVIEW_CRITERION, codeHeading);
  const closedCriterion = first.indexOf(prompts.CLOSED_CHECK_REVIEW_CRITERION, codeHeading);
  const criterionAt = first.indexOf(criterion, codeHeading);
  const questionsHeading = first.indexOf("The plan writer was given this rule on its questions to the user:");
  assert.ok(codeHeading >= 0 && closedRule > codeHeading && ruleAt > closedRule && ruleAt < testFirstCriterion, first);
  assert.ok(closedCriterion >= 0 && criterionAt > closedCriterion && criterionAt < questionsHeading, first);
  const commitHeading = first.indexOf("The plan writer was given this rule on committing the run's changes:");
  const commitGroup = first.slice(commitHeading, first.indexOf(prompts.COMMIT_STEP_REVIEW_CRITERION, commitHeading));
  assert.ok(commitHeading >= 0 && !commitGroup.includes(rule) && !commitGroup.includes(criterion), commitGroup);
});
