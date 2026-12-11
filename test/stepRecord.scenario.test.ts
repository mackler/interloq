// Issue #281: a later code review gives each step the test-first record of the execution phase that did it, so a
// step done in execution phase 1 is reviewed in code review 2 against phase 1's record, and no part judges checks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import type * as S from "../src/schema.ts";
import { finished, issue, respond, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const twoSteps = { stages: [{ number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }, { id: "S2", number: 2, label: "Second", text: "Write test/second.test.ts." }] }] };
const recordOf = (step: string, observed: string): S.StepTestFirst => ({ step, tests: [{ test: `test/${step}.test.ts`, observed }], refactor: `refactor of ${step}` });

test("code review 2's part of a step done in execution phase 1 carries phase 1's record and names phase 1", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    steps: [{ output: { ...noQuestions, plan: twoSteps } }, { output: respond([["W1-R1-1", "accepted"]]) }, { output: { ...noQuestions, plan: twoSteps } }],
    reviews: [{ issues: [] }, { issues: [issue("W1-R1-1")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    execs: [
      { ...finished, testFirst: [recordOf("S1", "PHASE-ONE-FAILURE")] },
      { ...finished, testFirst: [recordOf("S2", "PHASE-TWO-FAILURE")] },
    ],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, { reports: [["S2", "started"], ["S2", "done"]] }],
  });
  assert.equal(await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project), wiring))), 0);
  const review2 = probe.reviewer.partPrompts.filter((p) => p.includes("work-review-2/"));
  // Issue #282: S1 and S2 are both in stage 1, so one part carries both steps' records.
  const s1 = review2.find((p) => p.startsWith("Interloq review part: stage-1."));
  const s2 = s1;
  assert.ok(s1 !== undefined && s2 !== undefined, review2.map((p) => p.slice(0, 80)).join("\n"));
  assert.ok(s1.includes("The tests execution phase 1 reported as first failing for step S1") && s1.includes("PHASE-ONE-FAILURE"), s1.slice(-800));
  assert.ok(s2.includes("The tests execution phase 2 reported as first failing for step S2") && s2.includes("PHASE-TWO-FAILURE"));
  for (const p of [...probe.reviewer.partPrompts, ...probe.reviewer.prompts]) assert.ok(!p.includes("The check commands execution phase"));
});
