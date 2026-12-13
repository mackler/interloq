// Issue #287: code review 2 of #280's run replayed as code review 1 of a scripted run, through `program` over the
// scripted wiring: minor issues only in every cycle (as #280's review-1.json and review-2.json raised them, cycles 3 to
// 6 served by prompt with 4, 1, 3 and 2 minor issues). A minor issue counts only in the review's first cycle, so the
// review ends at cycle 2's response and leaves for the revision with every accepted correction; a fixture self-check
// shows the prompt-keyed later cycles are reached.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as S from "../src/schema.ts";
import * as prompts from "../src/prompts.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, type PlanningStep, type PromptKeyed, respond, type ReviewStep, scriptedItem, scriptedStart, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const raised = (id: string, scope: S.CorrectionScope, effect: "none" | "differs", severity: "major" | "minor" = "minor") => ({
  ...issue(id),
  severity,
  location: "test/questions.test.ts:444",
  [S.CORRECTION_SCOPE_FIELD]: scope,
  [S.WORK_EFFECT_FIELD]: effect === "none" ? { kind: "none" } : { kind: "differs", difference: "the test would differ" },
});
const disposition = (id: string, scope: S.CorrectionScope, action: "accepted" | "rejected" = "accepted", duplicateOf = "") =>
  ({ id, action, rationale: `it is right (${id})`, duplicate_of: duplicateOf, reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });

/** #280's table: the minor issues of cycles 3 to 6, all raised in stage 1's part. */
const laterCycles: readonly (readonly [number, number])[] = [
  [3, 4],
  [4, 1],
  [5, 3],
  [6, 2],
];
const stageIds = (n: number, count: number): readonly string[] => Array.from({ length: count }, (_, i) => `W1-R${n}-1-${i + 1}`);
const cycleTwoIds = stageIds(2, 4);

/** The run's scripts; `majorInCycleTwo` makes cycle 2's first issue major, so the review must go on (the self-check). */
const replay = async (majorInCycleTwo: boolean) => {
  const reviewsByPrompt: PromptKeyed<ReviewStep>[] = laterCycles.flatMap(([n, count]) => [
    { match: `ids of the form W1-R${n}-1, `, step: { issues: [] } },
    { match: `ids of the form W1-R${n}-1-1, `, step: { issues: stageIds(n, count).map((id) => raised(id, "work", "differs")) } },
  ]);
  const stepsByPrompt: PromptKeyed<PlanningStep>[] = laterCycles.map(([n, count]) => ({
    match: `\nThe review (work-review-1/review-${n}.json):\n`,
    step: response(...stageIds(n, count).map((id) => disposition(id, "work"))),
  }));
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition("W1-R1-1", "trivial"), disposition("W1-R1-1-1", "records"), disposition("W1-R1-1-2", "trivial")),
      response(disposition("W1-R2-1-1", "trivial"), disposition("W1-R2-1-2", "records"), disposition("W1-R2-1-3", "records"), disposition("W1-R2-1-4", "records")),
      { output: noQuestions },
    ],
    // The plan review, code review 1's cycles 1 and 2 (the whole part), planning phase 2's plan review, code review 2.
    reviews: [{ issues: [] }, { issues: [raised("W1-R1-1", "work", "differs")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: {
      "stage-1": [
        { issues: [raised("W1-R1-1-1", "work", "none"), raised("W1-R1-1-2", "work", "differs")] },
        { issues: [raised("W1-R2-1-1", "work", "differs", majorInCycleTwo ? "major" : "minor"), ...cycleTwoIds.slice(1).map((id) => raised(id, "records", "none"))] },
        { issues: [] },
      ],
    },
    reviewsByPrompt,
    stepsByPrompt,
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  return { code, probe, conversation: read(probe.dir, "conversation.md") };
};

test("#280's code review 2 replayed: a cycle of minor issues only ends the review at cycle 2, which leaves for the revision", async () => {
  const { code, probe, conversation } = await replay(false);
  assert.equal(code, 0, conversation.slice(-3000));
  assert.ok(exists(probe.dir, "work-review-1/review-2.json"), "cycle 2 ran");
  assert.ok(!exists(probe.dir, "work-review-1/review-3.json"), "no cycle 3");
  assert.ok(conversation.includes(`${cycleTwoIds.join(", ")} were collected`), conversation.slice(-3000));
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
  const revision = [...probe.planner.history.values()].flat().filter((p) => p.includes("The accepted corrections "));
  assert.ok(revision.length > 0, "a revision prompt naming the pending corrections");
  const ids = ["W1-R1-1", "W1-R1-1-1", "W1-R1-1-2", ...cycleTwoIds];
  assert.ok(
    revision.some((p) => ids.every((id) => p.includes(id))),
    revision.join("\n---\n").slice(0, 3000),
  );
});

test("fixture self-check: with cycle 2's first issue major, cycle 3's prompt-keyed scripts are served and end the review there", async () => {
  const { code, probe, conversation } = await replay(true);
  assert.equal(code, 0, conversation.slice(-3000));
  const three = read(probe.dir, "work-review-1/review-3.json");
  assert.ok(stageIds(3, 4).every((id) => three.includes(id)), three);
  assert.ok(!exists(probe.dir, "work-review-1/review-4.json"), "no cycle 4");
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
});

test("(d) a later cycle's minor issues all rejected: the review converges at cycle 2 and its line ends that nothing is left to correct", async () => {
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed],
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition("W1-R1-1", "work", "rejected")),
      response(disposition("W1-R2-1-1", "work", "rejected"), disposition("W1-R2-1-2", "work", "rejected")),
    ],
    reviews: [{ issues: [] }, { issues: [raised("W1-R1-1", "work", "differs", "major")] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [] }, { issues: [raised("W1-R2-1-1", "work", "differs"), raised("W1-R2-1-2", "work", "differs")] }] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  const conversation = read(probe.dir, "conversation.md");
  assert.equal(code, 0, conversation.slice(-3000));
  assert.ok(!exists(probe.dir, "work-review-1/review-3.json"), "no cycle 3");
  assert.ok(!exists(probe.dir, "planning-2"), "no planning phase 2");
  const block = conversation.indexOf("No counted issue");
  assert.ok(block >= 0, conversation.slice(-3000));
  const line = conversation
    .slice(block)
    .split("\n")
    .find((l) => l.includes("W1-R2-1-1") && l.includes("W1-R2-1-2") && l.includes("were not accepted") && l.includes("only in its first cycle"));
  assert.ok(line !== undefined, conversation.slice(-3000));
  assert.ok(line.trimEnd().endsWith("; nothing is left to correct."), line);
});

const INVESTIGATION_OPENING = "Your reply just given leaves disagreements on ";
test("(c) a later minor-only cycle whose response repeats a rejected issue under a new id ends the review with no investigation turn", async () => {
  const cycleTwo = response(disposition("W1-R2-1-1", "work", "rejected", "W1-R1-1-1"));
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed],
    execs: [finished, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition("W1-R1-1", "work"), disposition("W1-R1-1-1", "work", "rejected")),
      cycleTwo,
      { output: noQuestions },
    ],
    // The old code's investigation turn, scripted so that it runs to its end.
    stepsByPrompt: [{ match: INVESTIGATION_OPENING, step: cycleTwo }],
    reviews: [{ issues: [] }, { issues: [raised("W1-R1-1", "work", "differs", "major")] }, { issues: [] }, { issues: [] }, { issues: [] }],
    partReviews: { "stage-1": [{ issues: [raised("W1-R1-1-1", "work", "differs")] }, { issues: [raised("W1-R2-1-1", "work", "differs")] }, { issues: [] }] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  const conversation = read(probe.dir, "conversation.md");
  assert.equal(code, 0, conversation.slice(-3000));
  assert.ok(!exists(probe.dir, "work-review-1/cc-2-investigation-1.json"), "no investigation turn's reply");
  assert.ok(![...probe.planner.history.values()].flat().some((p) => p.includes(INVESTIGATION_OPENING)), "no investigation prompt");
  assert.ok(!exists(probe.dir, "work-review-1/review-3.json"), "no cycle 3");
  assert.ok(exists(probe.dir, "planning-2"), "planning phase 2");
});

test("(e) a later minor-only cycle whose response withdraws the last pending correction names its minor issues after the withdrawal", async () => {
  const withdraw = { id: "W1-R1-1", new_action: "rejected", explanation: "the edit is not needed", concern: "c", remedy: "m", resolution: null } as never;
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed],
    execs: [finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }],
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition("W1-R1-1", "trivial")),
      { output: respond([], { dispositions: [disposition("W1-R2-1", "work", "rejected")], self_corrections: [withdraw] }) },
    ],
    reviews: [{ issues: [] }, { issues: [raised("W1-R1-1", "trivial", "differs")] }, { issues: [raised("W1-R2-1", "work", "differs")] }],
    partReviews: { "stage-1": [{ issues: [] }, { issues: [] }] },
  });
  const code = await Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  const conversation = read(probe.dir, "conversation.md");
  assert.equal(code, 0, conversation.slice(-3000));
  assert.ok(!exists(probe.dir, "work-review-1/review-3.json"), "no cycle 3");
  assert.ok(!exists(probe.dir, "planning-2"), "no planning phase 2");
  assert.ok(!fs.readdirSync(path.join(probe.dir, "work-review-1")).some((f) => f.startsWith("in-place-")), "nothing made in place");
  const withdrawn = conversation.split("\n").findIndex((l) => l.includes("W1-R1-1") && l.includes("withdrawn"));
  assert.ok(withdrawn >= 0, conversation.slice(-3000));
  const line = prompts.minorConvergedLine("Work review 1", 2, { collected: [], notAccepted: ["W1-R2-1"] });
  const minor = conversation.split("\n").findIndex((l) => l.includes(line));
  assert.ok(minor > withdrawn, conversation.slice(-3000));
});
