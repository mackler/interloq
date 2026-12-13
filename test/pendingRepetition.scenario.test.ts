// Issue #288: the code review 3 of #280's run replayed as code review 1 of a scripted run, through `program` over the
// scripted wiring: the header defect (the whole part, major, work) and the joined lines (stage 1's part, minor,
// trivial) accepted in cycle 1 and repeated under new ids in every cycle from 2 to 5, each accepted as a duplicate of its
// cycle-1 id (cycles 3 to 5 served by prompt, so they never reach the later phases' queues). The review ends at cycle 2
// and leaves for the revision with both corrections; a fixture self-check shows the cycle-3 scripts are reached.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, type PlanningStep, type PromptKeyed, respond, type ReviewStep, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const scoped = (id: string, scope: S.CorrectionScope, severity: "major" | "minor", location: string) => ({
  ...issue(id),
  severity,
  location,
  [S.CORRECTION_SCOPE_FIELD]: scope,
  [S.WORK_EFFECT_FIELD]: { kind: "differs", difference: "the page would differ" },
});
const header = (id: string) => scoped(id, "work", "major", "web/src/components/Dashboard.svelte:126");
const joined = (id: string) => scoped(id, "trivial", "minor", "test/questions.test.ts:444");
const disposition = (id: string, scope: S.CorrectionScope, duplicateOf = "") =>
  ({ id, action: "accepted", rationale: `it is right (${id})`, duplicate_of: duplicateOf, reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });

const laterCycles = [3, 4, 5];
/** The run's scripts; `markCycleTwo` false accepts cycle 2's issues as fresh ones, so the review must go on (the self-check). */
const replay = async (markCycleTwo: boolean) => {
  const reviewsByPrompt: PromptKeyed<ReviewStep>[] = laterCycles.flatMap((n) => [
    { match: `ids of the form W1-R${n}-1, `, step: { issues: [header(`W1-R${n}-1`)] } },
    { match: `ids of the form W1-R${n}-1-1, `, step: { issues: [joined(`W1-R${n}-1-1`)] } },
  ]);
  const stepsByPrompt: PromptKeyed<PlanningStep>[] = laterCycles.map((n) => ({
    match: `\nThe review (work-review-1/review-${n}.json):\n`,
    step: response(disposition(`W1-R${n}-1`, "work", "W1-R1-1"), disposition(`W1-R${n}-1-1`, "trivial", "W1-R1-1-1")),
  }));
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed, passed, passed],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition("W1-R1-1", "work"), disposition("W1-R1-1-1", "trivial")),
      markCycleTwo ? response(disposition("W1-R2-1", "work", "W1-R1-1"), disposition("W1-R2-1-1", "trivial", "W1-R1-1-1")) : response(disposition("W1-R2-1", "work"), disposition("W1-R2-1-1", "trivial")),
      { output: noQuestions },
    ],
    // The plan review, code review 1's cycles 1 and 2, planning phase 2's plan review, code review 2.
    reviews: [{ issues: [] }, { issues: [header("W1-R1-1")] }, { issues: [header("W1-R2-1")] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [joined("W1-R1-1-1")] }, { issues: [joined("W1-R2-1-1")] }, { issues: [] }] },
    reviewsByPrompt,
    stepsByPrompt,
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  return { code, probe, conversation: read(probe.dir, "conversation.md") };
};

test("#280's code review 3 replayed: the repetitions of both pending corrections end the review at cycle 2, which leaves for the revision", async () => {
  const { code, probe, conversation } = await replay(true);
  assert.equal(code, 0, conversation.slice(-3000));
  assert.ok(exists(probe.dir, "work-review-1/review-2.json"), "cycle 2 ran");
  assert.ok(!exists(probe.dir, "work-review-1/review-3.json"), "no cycle 3");
  assert.ok(conversation.includes("other than repetitions of corrections already collected"), conversation.slice(-3000));
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
  const revision = [...probe.planner.history.values()].flat().filter((p) => p.includes("The accepted corrections "));
  assert.ok(revision.length > 0, "a revision prompt naming the pending corrections");
  assert.ok(
    revision.some((p) => p.includes("W1-R1-1") && p.includes("W1-R1-1-1")),
    revision.join("\n---\n").slice(0, 3000),
  );
});

test("fixture self-check: with cycle 2's issues accepted as fresh, cycle 3's prompt-keyed scripts are served and end the review there", async () => {
  const { code, probe, conversation } = await replay(false);
  assert.equal(code, 0, conversation.slice(-3000));
  const three = read(probe.dir, "work-review-1/review-3.json");
  assert.ok(three.includes("W1-R3-1") && three.includes("W1-R3-1-1"), three);
  assert.ok(!exists(probe.dir, "work-review-1/review-4.json"), "no cycle 4");
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
});
