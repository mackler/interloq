// Issue #294: over the scripted wiring, an implementation run's plan writer is given the closed-check rule, and Codex's
// first plan review is given the rule and its criterion.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import type * as S from "../src/schema.ts";
import { finished, questionEntry, runRefinement, scriptedStart, summaryReply, tempRepo, testLayer, testWiring } from "./helpers.ts";

const plan = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "Change a.txt", text: "Change a.txt. Check: `npm run test:unit`." }] }] };

test("the plan writer's request carries the closed-check rule, and the first plan review the rule and the criterion", async () => {
  assert.ok(prompts.CLOSED_CHECK_RULE.length > 0 && prompts.CLOSED_CHECK_REVIEW_CRITERION.length > 0);
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: { questions_for_user: [], plan } }],
    reviews: [{ issues: [] }, { issues: [] }],
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const planner = [...probe.planner.history.values()].flat();
  const writer = planner.find((p) => p.includes("plan.json") && p.includes(prompts.REPORT_INVENTORY_RULE));
  assert.ok(writer !== undefined, "the plan writer's request");
  assert.ok(writer.includes(prompts.CLOSED_CHECK_RULE), "the plan writer is given the closed-check rule");
  const review = probe.reviewer.prompts.find((p) => p.includes(prompts.REPORT_INVENTORY_REVIEW_CRITERION));
  assert.ok(review !== undefined, "the first plan review's request");
  assert.ok(review.includes(prompts.CLOSED_CHECK_RULE) && review.includes(prompts.CLOSED_CHECK_REVIEW_CRITERION));
});

const q1: S.QuestionEntry = questionEntry("Q1", "question Q1?", [["A", "a"], ["B", "b"]], { context: "c", reason: "the codebase does not determine it", default_answer: "A" });

test("a refinement's question list and its review carry the closed-check concern, and the requirements review its criterion", async () => {
  assert.ok(prompts.CLOSED_CHECK_CONCERN.length > 0 && prompts.CLOSED_CHECK_REQUIREMENTS_CRITERION.length > 0);
  const { layer, probe } = testLayer(tempRepo(), {
    answers: ["A"],
    closings: [{ output: summaryReply("Q1: A", "Complete.") }],
    steps: [{ output: { questions: [q1] } }],
    reviews: [{ issues: [] }, { issues: [] }],
  });
  await runRefinement(layer);
  const planner = [...probe.planner.history.values()].flat();
  const list = planner.find((p) => p.includes(prompts.TASK_CONCERNS[0]!));
  assert.ok(list !== undefined, "the question list's request");
  assert.ok(list.includes(prompts.CLOSED_CHECK_CONCERN), "the question list's writer is given the concern");
  const questionReview = probe.reviewer.prompts.find((p) => p.includes(prompts.TASK_CONCERNS[0]!));
  assert.ok(questionReview !== undefined && questionReview.includes(prompts.CLOSED_CHECK_CONCERN), "the question review is given the concern");
  const requirementsReview = probe.reviewer.prompts.find((p) => p.includes("requirements.md") && p.includes("Skipped questions"));
  assert.ok(requirementsReview !== undefined, "the requirements review's request");
  assert.ok(requirementsReview.includes(prompts.CLOSED_CHECK_REQUIREMENTS_CRITERION));
});
