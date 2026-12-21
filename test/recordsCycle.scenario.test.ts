// Issue #273: a records-only objection Codex states changes nothing in the work is amended in place and reviewed by no
// further cycle; a batch beside a check is reviewed by the next cycle with the check alone. Each scenario runs through
// `program` over the scripted wiring, its exit code asserted.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, type PlanningStep, scriptedItem, scriptedStart, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const report: S.ExecOutcome = { ...finished, summary: "the job's tool check is narrowed" };
const scoped = (id: string, scope: S.CorrectionScope, effect: "none" | "differs" = "differs") => ({
  ...issue(id),
  location: "S1",
  [S.CORRECTION_SCOPE_FIELD]: scope,
  [S.WORK_EFFECT_FIELD]: effect === "none" ? { kind: "none" } : { kind: "differs", difference: "the report would list more" },
});
const disposition = (id: string, scope: S.CorrectionScope, action: S.Disposition["action"] = "accepted") =>
  ({ id, action, rationale: `it is right (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });
const empty = () => ({ issues: [] });
const reviews = (n: number) => Array.from({ length: n }, empty);
const runProgram = (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), config, suite: [passed, passed, passed, passed], execs: [report, finished], execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}], ...options });
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring))) };
};
/** The whole-work prompts of code review 1, cycle by cycle: every whole-work prompt after the plan review's. */
const codeReviewPrompts = (probe: ReturnType<typeof runProgram>["probe"]): readonly string[] => probe.reviewer.prompts.slice(1);

test("(2) Q1 alone: cycle 1's only issue is records with no effect on the work: a response, an amendment, convergence in cycle 1", async () => {
  const X = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(X, "records")), { output: { amendments: [{ id: X, text: "the inventory is complete" }] } }],
    reviews: reviews(4),
    partReviews: { "stage-1": [{ issues: [scoped(X, "records", "none")] }] },
  });
  const conversation = () => read(probe.dir, "conversation.md");
  assert.equal(await code, 0, conversation().slice(-3000));
  assert.ok(!exists(probe.dir, "work-review-1/review-2.json"), "no cycle 2");
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: X, round: 1, text: "the inventory is complete" }]);
  assert.ok(conversation().includes("no correction needs review, so no further cycle is to follow"), conversation().slice(-3000));
  assert.ok(conversation().includes("raised no counted issue in cycle 1"), conversation().slice(-3000));
  assert.ok(!conversation().includes("raised none in cycle 1"), conversation().slice(-3000));
});

test("(3a) a mixed batch: a records correction with no effect beside a check is made in place, and a next cycle follows", async () => {
  const X = "W1-R1-1-1", Y = "W1-R1-1-2";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(X, "records"), disposition(Y, "check")),
      { output: { corrections: [{ id: X, outcome: { kind: "records", text: "listed" } }, { id: Y, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
    ],
    reviews: reviews(5),
    partReviews: { "stage-1": [{ issues: [scoped(X, "records", "none"), scoped(Y, "check")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(exists(probe.dir, "work-review-1/in-place-2.json"));
  assert.equal(codeReviewPrompts(probe).length, 3, "cycle 3 reviews the batch");
  assert.ok(read(probe.dir, "conversation.md").includes(`cycle 3 is to review ${Y}, and ${X} is to be made without review`));
});

// Issue #273, S4: the run of adammackler/iou-notes item #147 replayed: W2-R1-S11-1 accepted as records in cycle 1 and
// amended at cycle 2's end; cycle 3, after a batch of records alone, is reviewed by the whole-work request alone, raises
// it again stating that nothing in the work would differ, and its amendment ends the review with no fourth cycle.
const twoStages = {
  stages: [
    { number: 1, title: "the work", steps: [{ id: "S1", number: 1, label: "First", text: "Write test/first.test.ts." }, { id: "S2", number: 2, label: "Second", text: "Write test/second.test.ts." }] },
    { number: 2, title: "the rest", steps: [{ id: "S3", number: 1, label: "Third", text: "Write test/third.test.ts." }, { id: "S4", number: 2, label: "Fourth", text: "Write test/fourth.test.ts." }] },
  ],
};

test("(1) the iou-notes run replayed: the inventory raised again in cycle 3 with no effect on the work is amended without review; no cycle 4", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: { ...noQuestions, plan: twoStages } },
      response(disposition(A, "records")),
      { output: { amendments: [{ id: A, text: "the ae_ functions listed" }] } },
      response(disposition(A, "records")),
      { output: { amendments: [{ id: A, text: "every helper listed one by one" }] } },
    ],
    reviews: [empty(), empty(), empty(), { issues: [scoped(A, "records", "none")] }, empty()],
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, empty(), empty()], "stage-2": [empty(), empty(), empty()] },
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"], ["S2", "started"], ["S2", "done"], ["S3", "started"], ["S3", "done"], ["S4", "started"], ["S4", "done"]] }, {}],
  });
  const conversation = () => read(probe.dir, "conversation.md");
  assert.equal(await code, 0, conversation().slice(-3000));
  assert.ok(exists(probe.dir, "work-review-1/review-3.json"));
  assert.ok(!exists(probe.dir, "work-review-1/review-4.json"), "no cycle 4");
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.equal(probe.reviewer.partPrompts.filter((p) => p.includes("work-review-1/changes.diff")).length, 4, "the two stage parts in cycles 1 and 2 alone");
  assert.equal(codeReviewPrompts(probe).length, 3, "one whole-work request in each of three cycles");
  assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments.map((a: { round: number }) => a.round), [1, 3]);
  assert.ok(conversation().includes("raised no counted issue in cycle 3"), conversation().slice(-3000));
  assert.ok(!conversation().includes("raised none in cycle 3"), conversation().slice(-3000));
  assert.ok(conversation().includes("no correction needs review, so no further cycle is to follow"));
});

test("(3b) the mixed batch's next cycle calls every part, and its note names the check and not the correction made without review", async () => {
  const X = "W1-R1-1-1", Y = "W1-R1-1-2";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(X, "records"), disposition(Y, "check")),
      { output: { corrections: [{ id: X, outcome: { kind: "records", text: "listed" } }, { id: Y, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
    ],
    reviews: reviews(5),
    partReviews: { "stage-1": [{ issues: [scoped(X, "records", "none"), scoped(Y, "check")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const cycle3 = [codeReviewPrompts(probe)[2]!, probe.reviewer.partPrompts[2]!];
  assert.equal(probe.reviewer.partPrompts.length, 3, "the stage part in every cycle");
  for (const prompt of cycle3) {
    assert.ok(prompt.includes(`- ${Y} (first accepted in cycle 1)`), prompt.slice(-2000));
    assert.ok(prompt.includes(`${Y} (made at the end of cycle 2)`), prompt.slice(-2000));
    assert.ok(!prompt.includes(`- ${X} (first accepted`) && !prompt.includes(`${X} (made at the end of cycle`), prompt.slice(-2000));
  }
});
