// Issue #281 (the developer's decision of 11 Dec 2026, superseding issue #245's criterion): the code review judges no
// step's checks, and the issue #183 exemptions that qualified the earlier criterion stay removed.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as prompts from "../src/prompts.ts";
import { TEST_ROOT } from "./helpers.ts";

// Issue #281 (the developer's decision of 11 Dec 2026): the code review judges no step's checks at all.
test("issue #281: no part of the code review carries a check criterion or the checks a step reported", () => {
  for (const [round, thread] of [[1, "continued"], [3, "new"]] as const)
    for (const part of [{ _tag: "Whole" } as const, { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "l", text: "t", record: null }] } as const]) {
      const text = prompts.workReviewPrompt(TEST_ROOT, 1, round, false, thread, part, null);
      assert.ok(!text.includes("that its reported checks do not include"), `${part._tag} ${round}`);
      assert.ok(!text.includes("npm run test:unit"), `${part._tag} ${round}`);
    }
  assert.equal((prompts as Record<string, unknown>).WORK_CHECK_CRITERION, undefined);
  assert.equal((prompts as Record<string, unknown>).NAMED_CHECK_NOT_RUN, undefined);
});

test("the issue #183 exemptions, which qualified the removed clauses, are gone", () => {
  for (const name of ["PROJECT_RULE_EXEMPTION", "STEP_RULE_EXEMPTION", "EXEMPTED_CHECKS_TIMED"]) {
    assert.equal((prompts as Record<string, unknown>)[name], undefined, name);
  }
});

test("the writer's rule and the plan review's criterion are not tightened", () => {
  assert.equal(
    prompts.STEP_CHECK_TOUCHED_ONLY,
    "A step's check runs only the tests its change touches, and all of its check commands together finish within 2 minutes; where the touched tests would take longer, the step runs the part that fits and leaves the rest unrun.",
  );
  assert.equal(
    prompts.STEP_CHECK_REVIEW_CRITERION,
    "Raise an issue for a remaining step whose text names no check command, whose named checks run tests the step's change does not touch or are expected to take more than 2 minutes together, or that runs the whole test suite.",
  );
  assert.ok(prompts.STEP_CHECK_REVIEW_CRITERION.includes(`${prompts.STEP_CHECK_LIMIT_MS / 60_000} minutes`));
});
