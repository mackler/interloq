// Issue #298: over the scripted wiring, an implementation run's plan writer is given the facts rule, and Codex's first
// plan review is given the rule and its criterion.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import { finished, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const plan = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "Change a.txt", text: "Change a.txt. Check: `npm run test:unit`." }] }] };

test("the plan writer's request carries the facts rule, and the first plan review the rule and the criterion", async () => {
  assert.ok(prompts.REPORT_FACTS_RULE.length > 0 && prompts.REPORT_FACTS_REVIEW_CRITERION.length > 0);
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
  assert.ok(writer.includes(prompts.REPORT_FACTS_RULE), "the plan writer is given the facts rule");
  const review = probe.reviewer.prompts.find((p) => p.includes(prompts.REPORT_INVENTORY_REVIEW_CRITERION));
  assert.ok(review !== undefined, "the first plan review's request");
  assert.ok(review.includes(prompts.REPORT_FACTS_RULE) && review.includes(prompts.REPORT_FACTS_REVIEW_CRITERION));
});
