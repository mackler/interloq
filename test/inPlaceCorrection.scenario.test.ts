// Issue #269: a code review whose accepted corrections are all records, checks to run or trivial edits makes them in
// place, in its own session, and reviews them in its next cycle; any correction stated `work` sends the run back to
// planning with every accepted correction. Each scenario runs through `program` over the scripted wiring.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect, Fiber, Result } from "effect";
import { exitCodeOf, program } from "../src/program.ts";
import { decodeServer } from "../src/protocol.ts";
import { emptyRun, foldEvent } from "../web/src/state.ts";
import type { ConcludedEnding } from "../src/ending.ts";
import { COMPLETED, HALTED, INTERRUPTED, endedEvent } from "./endingFixtures.ts";
import { renderDecision } from "../src/render.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import type { OpenDispute } from "../src/openDisputes.ts";
import { fakeTrackerOf, finished, issue, questionOf, respond, type ReviewStep, scriptedItem, scriptedStart, type PlanningStep, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const report: S.ExecOutcome = { ...finished, summary: "the rail is labeled" };
// Issue #287: major, since a code review counts a minor issue only in its first cycle and these tests concern how later
// cycles end for other reasons; with countMinor true a minor issue counted as a major one does before issue #287.
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "major" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
const disposition = (id: string, scope: S.CorrectionScope, action: S.Disposition["action"] = "accepted") =>
  ({ id, action, rationale: `it is right (${id})`, duplicate_of: "", reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
const response = (...dispositions: readonly never[]): PlanningStep => ({ output: respond([], { dispositions }) });
const empty = () => ({ issues: [] });
const reviews = (n: number) => Array.from({ length: n }, empty);
const runProgram = (options: TestOptions) => {
  const { wiring, probe } = testWiring(tempRepo(), { tracker: fakeTrackerOf([scriptedItem]), config, suite: [passed, passed, passed, passed], execs: [report, finished], execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}], ...options });
  return { probe, code: Effect.runPromise(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring))) };
};
const phasesBegun = (notified: readonly { _tag: string }[]) => notified.flatMap((e) => (e._tag === "PhaseBegan" ? [(e as unknown as { phase: { kind: string } }).phase.kind] : []));
const inPlaceCalls = (probe: ReturnType<typeof runProgram>["probe"]) => probe.planner.capabilities.filter((c) => c === "inPlace").length;
/** Planning phase 2's revision prompt after code review 1, or undefined. */
const revisionPrompt = (probe: ReturnType<typeof runProgram>["probe"]): string | undefined => [...probe.planner.history.values()].flat().find((p) => p.includes("Correct every issue accepted in those cycles"));
const amendmentAsked = (probe: ReturnType<typeof runProgram>["probe"]): boolean => [...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report"));
/** A commit of a.txt in the project, as the in-place call's trivial edit makes it. */
const commitEdit = (project: () => string) => () => {
  fs.appendFileSync(path.join(project(), "a.txt"), "trivial edit\n");
  execFileSync("git", ["-C", project(), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "trivial edit"]);
};
/** The whole-work prompts of code review 1, cycle by cycle: every whole-work prompt after the plan review's. */
const codeReviewPrompts = (probe: ReturnType<typeof runProgram>["probe"]): readonly string[] => probe.reviewer.prompts.slice(1);

test("(1) code review 4 of the run of issue #261, replayed: one work correction and six records go to planning phase 2 together", async () => {
  const ids = ["W1-R1-1-1", "W1-R1-1-2", "W1-R1-1-3", "W1-R1-1-4", "W1-R1-1-5", "W1-R1-1-6", "W1-R1-1-7"];
  const scopes: S.CorrectionScope[] = ["work", "records", "records", "records", "records", "records", "records"];
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(...ids.map((id, k) => disposition(id, scopes[k]!))), { output: noQuestions }],
    reviews: reviews(5),
    partReviews: { "stage-1": [{ issues: ids.map((id, k) => scoped(id, scopes[k]!)) }, empty(), empty()] },
  });
  assert.equal(await code, 0);
  assert.ok(exists(probe.dir, "planning-2"));
  assert.equal(inPlaceCalls(probe), 0, "no in-place call");
  assert.ok(!amendmentAsked(probe), "no amendment call");
  const revision = [...probe.planner.history.values()].flat().find((p) => p.includes("Correct every issue accepted in those cycles"));
  assert.ok(revision !== undefined && revision.includes("work-review-1/round-1.json"), "the revision names the code review's rounds");
});

test("(2) records, check and trivial corrections are made in place by one call, reviewed in the next cycle, and the run finishes with one planning phase", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1", B = "W1-R1-1-2", C = "W1-R1-1-3";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(B, "check"), disposition(C, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "the report omitted it" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "12 passed" } }, { id: C, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
    ],
    reviews: reviews(4),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records"), scoped(B, "check"), scoped(C, "trivial")] }, empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1, "one in-place call");
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.deepEqual(phasesBegun(probe.ui.notified).filter((k) => k === "planning" || k === "execution"), ["planning", "execution"]);
  const batch = JSON.parse(read(probe.dir, "work-review-1/in-place-2.json"));
  assert.equal(batch.round, 2);
  assert.deepEqual(batch.corrections.map((c: { id: string; round: number }) => [c.id, c.round]), [[A, 1], [B, 1], [C, 1]]);
  assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: A, round: 1, text: "the report omitted it" }]);
  const cycles = codeReviewPrompts(probe);
  assert.equal(cycles.length, 3);
  assert.ok(cycles[2]!.includes("in-place-2.json") && !cycles[1]!.includes("in-place-2.json") && !cycles[0]!.includes("in-place-2.json"), "only cycle 3 carries the note");
  assert.ok(cycles[2]!.includes("a typo") && cycles[2]!.includes("abc1234") && cycles[2]!.includes("12 passed"), "the note lists the corrections made");
  assert.deepEqual(probe.suite.runs.map((r) => r.command), [config.suiteCommand, config.endToEndCommand]);
});

test("(3) a check reported failed: Codex raises it in the next cycle, accepted as work, and the run returns to planning", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: false, result: "1 failed" } }] } },
      response(disposition("W1-R3-1-1", "work")),
      { output: noQuestions },
    ],
    reviews: reviews(7),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), { issues: [scoped("W1-R3-1-1", "work")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(4) the agents disagree on a kind (Codex trivial, Claude Code check): work, planning phase 2, no in-place call", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: noQuestions }],
    reviews: reviews(5),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), empty()] },
  });
  assert.equal(await code, 0);
  assert.equal(inPlaceCalls(probe), 0);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(5) a correction reported not made: the next end leaves for planning", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [{ id: A, outcome: { kind: "notMade", reason: "the command needs a server" } }] } }, { output: noQuestions }],
    reviews: reviews(6),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(6) the in-place reply's validation: a missing id is repaired; a second failure halts with exit 1", async () => {
  const A = "W1-R1-1-1";
  const ok = { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } };
  const repaired = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] } }, ok],
    reviews: reviews(4),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), empty()] },
  });
  assert.equal(await repaired.code, 0);
  assert.ok(exists(repaired.probe.dir, "work-review-1/in-place-2.json"));
  const halted = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] } }, { output: { corrections: [] } }],
    reviews: reviews(3),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty()] },
  });
  assert.equal(await halted.code, 1);
  assert.ok(read(halted.probe.dir, "conversation.md").includes(prompts.inPlaceCorrectionInvalidText([{ kind: "missing", id: A }])));
});

// Issue #273 (Q2): the mixed batch at cycle 2 corrected the report, so C, a records issue raised in cycle 3, does not count:
// cycle 3 is a closing round whose amendment is made without review and ends the review. Before issue #273 the amendment
// was made at cycle 4's end and reviewed by cycle 5.
test("(7) a mixed batch at cycle 2, then a records issue after the report's correction amended without review at cycle 3: both in the report's amendments, no fourth cycle", async () => {
  const A = "W1-R1-1-1", B = "W1-R1-1-2", C = "W1-R3-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(B, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "first" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
      response(disposition(C, "records")),
      { output: { amendments: [{ id: C, text: "second" }] } },
    ],
    reviews: reviews(6),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records"), scoped(B, "check")] }, empty(), { issues: [scoped(C, "records")] }] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: A, round: 1, text: "first" }, { id: C, round: 3, text: "second" }]);
  assert.ok(exists(probe.dir, "work-review-1/in-place-2.json") && exists(probe.dir, "work-review-1/in-place-3.json"));
  assert.ok(!exists(probe.dir, "work-review-1/review-4.json"), "no fourth cycle");
  const cycles = codeReviewPrompts(probe);
  assert.equal(cycles.length, 3);
  assert.deepEqual(cycles.map((p) => p.includes("in-place-2.json")), [false, false, true]);
  const first = prompts.madeInPlaceExemption([{ id: A, round: 2 }, { id: B, round: 2 }]);
  assert.ok(!cycles[0]!.includes(first) && !cycles[1]!.includes(first), "cycles 1 and 2 carry no note");
  assert.ok(cycles[2]!.includes(first), "cycle 3 names the first batch's ids");
  assert.equal(probe.reviewer.partPrompts.length, 3);
  assert.equal(new Set(probe.reviewer.callPhases.slice(1)).size, 1, "the whole-work part keeps one thread across the batches");
});

test("(8) a delayed batch: records accepted in cycle 1 and a check in cycle 2, made at cycle 3's end, reach cycle 4 alone", async () => {
  const A = "W1-R1-1-1", B = "W1-R2-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records")),
      response(disposition(B, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "t" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
    ],
    reviews: reviews(5),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, { issues: [scoped(B, "check")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const batch = JSON.parse(read(probe.dir, "work-review-1/in-place-3.json"));
  assert.deepEqual(batch.corrections.map((c: { id: string; round: number }) => [c.id, c.round]), [[A, 1], [B, 2]]);
  assert.deepEqual(codeReviewPrompts(probe).map((p) => p.includes("in-place-3.json")), [false, false, false, true]);
});

for (const [label, file] of [["the previous batch's record", "work-review-1/in-place-2.json"], ["the report's amendments", "execution-1/report-amendment.json"]] as const) {
  test(`(9) the records guard: an in-place call that edits ${label} halts with RecordsChanged`, async () => {
    const A = "W1-R1-1-1", D = "W1-R1-1-2", B = "W1-R3-1-1";
    const { probe, code } = runProgram({
      steps: [
        { output: noQuestions, plan: "v1" },
        response(disposition(A, "records"), disposition(D, "check")),
        { output: { corrections: [{ id: A, outcome: { kind: "records", text: "t" } }, { id: D, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
        response(disposition(B, "trivial")),
        { output: { corrections: [{ id: B, outcome: { kind: "trivial", change: "c", commit: "abc" } }] }, editRecord: { file, content: "{}" } },
      ],
      reviews: reviews(5),
      partReviews: { "stage-1": [{ issues: [scoped(A, "records"), scoped(D, "check")] }, empty(), { issues: [scoped(B, "trivial")] }, empty()] },
    });
    assert.equal(await code, 1);
    const conversation = read(probe.dir, "conversation.md");
    assert.match(conversation, /Halted \(exit code 1\)/);
    assert.ok(conversation.slice(conversation.lastIndexOf("Halted")).includes(path.basename(file)), conversation.slice(-1500));
    // Issue #265: the halt names the guarded call, a correction made in place.
    assert.ok(conversation.slice(conversation.lastIndexOf("Halted")).includes(prompts.guardedCallPhrase("inPlaceCorrection")), conversation.slice(-1500));
    assert.equal(inPlaceCalls(probe), 2);
  });
}

// Issue #265: an amendment of the report alone that edits a guarded record halts naming the amendment.
test("(9b) the records guard over the amendment of the report names the amendment", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records")),
      { output: { amendments: [{ id: A, text: "the report omitted it" }] }, editRecord: { file: "plan.md", content: "x" } },
    ],
    reviews: reviews(3),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, empty(), empty()] },
  });
  assert.equal(await code, 1);
  const conversation = read(probe.dir, "conversation.md");
  const halt = conversation.slice(conversation.lastIndexOf("Halted"));
  assert.ok(halt.includes(prompts.guardedCallPhrase("recordsAmendment")) && !halt.includes("work response"), conversation.slice(-1500));
});

test("(10) S11: records amended at cycle 2's end, then raised again as trivial in cycle 3: work, planning phase 2, no in-place call", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records")),
      { output: { amendments: [{ id: A, text: "the report omitted it" }] } },
      response(disposition(A, "trivial")),
      { output: noQuestions },
    ],
    // Issue #273: cycle 3 follows a batch of records alone, so the whole-work request alone raises A again.
    reviews: [empty(), empty(), empty(), { issues: [scoped(A, "trivial")] }, ...reviews(5)],
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, empty(), empty(), empty(), empty()] },
  });
  const exit = await code.catch((e: unknown) => e);
  assert.equal(inPlaceCalls(probe), 0, "no in-place call");
  assert.equal(exit, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(exists(probe.dir, "planning-2"));
});

/** The diffs the work review's subject showed, in order. */
const shownDiffs = (probe: ReturnType<typeof runProgram>["probe"]): readonly string[] =>
  probe.ui.notified.flatMap((e) => {
    const shown = e as unknown as { _tag: string; subject: unknown; document: { _tag: string; text: string } };
    return shown._tag === "DocumentShown" && JSON.stringify(shown.subject) === JSON.stringify({ work: 1 }) && shown.document._tag === "Diff" ? [shown.document.text] : [];
  });

test("(11) S12: a trivial edit made in place and then the round limit: the saved and shown change record holds the edit", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    config: { ...config, maxRounds: 2 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
      { output: noQuestions },
    ],
    reviews: reviews(8),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.collectedLimitLine("Work review 1", 2)), "the loop left at its limit");
  assert.ok(read(probe.dir, "work-review-1/changes.diff").includes("trivial edit"), "the saved change record holds the edit");
  assert.ok(shownDiffs(probe).at(-1)?.includes("trivial edit"), "the last diff shown holds the edit");
  // S20 (W2-R1-1): the round limit's exit tells the revision the correction made in place.
  assert.ok(revisionPrompt(probe)?.includes(`${A} (made at the end of cycle 2)`), revisionPrompt(probe));
});

test("(12) S12: a trivial edit made in place while the idle question is answered: the boundary leaves, and the change record holds the edit", async () => {
  const ref: { project: string; probe: ReturnType<typeof runProgram>["probe"] | null } = { project: "", probe: null };
  const A = "W1-R1-1-1", Z = "W1-R2-1-1";
  let started: () => void = () => {};
  const inPlace = new Promise<void>((r) => (started = r));
  const deadline = Date.now() + 120_000;
  const taken = async (): Promise<void> => {
    while (!(ref.probe?.ui.takes ?? []).some((t) => t.text === "1")) {
      if (Date.now() > deadline) throw new Error("the idle answer was not taken");
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  const { probe, code } = runProgram({
    config: { ...config, maxIdleRounds: 1 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      response(disposition(Z, "trivial", "rejected")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: () => { commitEdit(() => ref.project)(); started(); }, gate: taken },
      { output: noQuestions },
    ],
    reviews: reviews(10),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, { issues: [scoped(Z, "trivial")] }, empty(), empty(), empty()] },
    answers: [{ beside: "1", when: () => inPlace }],
  });
  ref.project = probe.project;
  ref.probe = probe;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"), "the boundary after the batch leaves for planning");
  assert.ok(read(probe.dir, "work-review-1/changes.diff").includes("trivial edit"), "the saved change record holds the edit");
  assert.ok(shownDiffs(probe).at(-1)?.includes("trivial edit"), "the last diff shown holds the edit");
  // S20 (W2-R1-1): the boundary's exit tells the revision the correction made in place.
  assert.ok(revisionPrompt(probe)?.includes(`${A} (made at the end of cycle 3)`), revisionPrompt(probe));
});

test("(13) S13: corrections made in place and raised again are pending, not exempt, until their next batch is made", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1", B = "W1-R1-1-2";
  const batch = { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }, { id: B, outcome: { kind: "records", text: "the report omitted it" } }] }, onCall: commitEdit(() => ref.project) };
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "trivial"), disposition(B, "records")), batch, response(disposition(A, "trivial"), disposition(B, "records")), batch],
    reviews: reviews(8),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial"), scoped(B, "records")] }, empty(), { issues: [scoped(A, "trivial"), scoped(B, "records")] }, empty(), empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.ok(exists(probe.dir, "work-review-1/in-place-2.json") && exists(probe.dir, "work-review-1/in-place-4.json"));
  const cycles = codeReviewPrompts(probe);
  assert.equal(cycles.length, 5);
  const names = (text: string, cycle: number) => [A, B].every((id) => text.includes(`${id} (made at the end of cycle ${cycle})`));
  assert.ok(names(cycles[2]!, 2), "cycle 3 names both");
  assert.ok(!cycles[3]!.includes("(made at the end of cycle"), "cycle 4 names neither, since both are pending again");
  // Issue #273 (Q2): the batch at cycle 2 corrected the report, so B, raised again in cycle 3 as records, is made at
  // cycle 4's end without review, and cycle 5's exemption names A alone.
  assert.ok(cycles[4]!.includes(`${A} (made at the end of cycle 4)`) && !cycles[4]!.includes(`${B} (made at the end of cycle`) && !cycles[4]!.includes("(made at the end of cycle 2)"), "cycle 5 names A with cycle 4, and not B");
});

test("(14) S14: after a batch, a step part's schema, validation and collision repair turns each carry the cycle's note once", async () => {
  const A = "W1-R1-1-1", X = "W1-R3-1-1", W = "W1-R3-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
      response(disposition(W, "work", "rejected")),
    ],
    reviews: [empty(), empty(), empty(), { issues: [scoped(W, "work")] }, empty(), empty()],
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), { issues: [], raw: "not json" }, { issues: [scoped(X, "work"), scoped(X, "work")] }, { issues: [scoped(W, "work")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const note = prompts.madeInPlaceExemption([{ id: A, round: 2 }]);
  const count = (text: string) => text.split(note).length - 1;
  const cycle3 = probe.reviewer.partPrompts.slice(2, 6);
  assert.equal(cycle3.length, 4, "the review and its three repair turns");
  assert.deepEqual(cycle3.map(count), [1, 1, 1, 1], "the note once in each turn of the cycle");
});

// Issue #269, S19 (W1-R1-S3-1, code review 2): a withdrawal of a pending correction does not erase its id's kind history.
test("(15) S19: A check withdrawn, B records amended, A raised again trivial: work, planning phase 2, no in-place call", async () => {
  const A = "W1-R1-1-1", B = "W1-R1-1-2", Z = "W1-R2-1-1";
  const withdrawing = (): PlanningStep => ({ output: respond([], { dispositions: [disposition(Z, "records", "rejected")], self_corrections: [{ id: A, new_action: "rejected", explanation: "the check is already reported", concern: "c", remedy: "m", resolution: null }] as never }) });
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "check"), disposition(B, "records")),
      withdrawing(),
      withdrawing(),
      { output: { amendments: [{ id: B, text: "the report omitted it" }] } },
      response(disposition(A, "trivial")),
      { output: noQuestions },
    ],
    // Issue #273: cycle 4 follows a batch of records alone, so the whole-work request alone raises A again.
    reviews: [empty(), empty(), empty(), empty(), { issues: [scoped(A, "trivial")] }, ...reviews(7)],
    partReviews: { "stage-1": [{ issues: [scoped(A, "check"), scoped(B, "records")] }, { issues: [scoped(Z, "records")] }, empty(), empty(), empty(), empty()] },
  });
  const ended = await code.catch((e: unknown) => e);
  assert.equal(inPlaceCalls(probe), 0, "no in-place call");
  assert.equal(ended, 0, read(probe.dir, "conversation.md").slice(-3000));
  const conversation = read(probe.dir, "conversation.md");
  assert.deepEqual(JSON.parse(read(probe.dir, "work-review-1/in-place-3.json")).corrections.map((c: { id: string }) => c.id), [B]);
  assert.ok(conversation.includes(prompts.correctionsWithdrawnLine("Work review 1", [{ id: A as never, round: 1, scope: "check", made: null, withoutReview: false }])), conversation.slice(-3000));
  assert.ok(exists(probe.dir, "planning-2"));
  const revision = [...probe.planner.history.values()].flat().find((p) => p.includes("Correct every issue accepted in those cycles"));
  assert.ok(revision !== undefined, "planning phase 2 revises from the code review");
  // S26 (W3-R1-S19-4): the revision prompt names A, pending at the review's end, as to be corrected in this revision.
  assert.ok(revision.includes(`${A} (first accepted in cycle 4)`) && revision.includes("are to be made in this revision"), revision);
  // The leave line names A as pending work.
  assert.ok(conversation.includes(prompts.collectedLeaveLine("Work review 1", 5, [{ id: A as never, round: 4, scope: "work", made: null, withoutReview: false }], [{ id: B as never, round: 1, scope: "records", made: 3, withoutReview: false }], 5)), conversation.slice(-3000));
});

// Issue #269, S20 (W2-R1-1): the revision is told only the corrections still made at the review's end.
for (const again of [true, false]) {
  test(`(16${again ? "a" : "b"}) S20: A trivial made at cycle 2's end, then ${again ? "A raised again with" : "only"} a work correction W in cycle 3: the revision ${again ? "is not told A was made" : "names A as made"}`, async () => {
    const ref: { project: string } = { project: "" };
    const A = "W1-R1-1-1", W = "W1-R3-1-1";
    const { probe, code } = runProgram({
      steps: [
        { output: noQuestions, plan: "v1" },
        response(disposition(A, "trivial")),
        { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
        again ? response(disposition(A, "trivial"), disposition(W, "work")) : response(disposition(W, "work")),
        { output: noQuestions },
      ],
      reviews: reviews(10),
      partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), { issues: again ? [scoped(A, "trivial"), scoped(W, "work")] : [scoped(W, "work")] }, empty(), empty(), empty()] },
    });
    ref.project = probe.project;
    assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
    assert.ok(exists(probe.dir, "planning-2"));
    const revision = revisionPrompt(probe);
    assert.ok(revision !== undefined);
    if (again) {
      assert.ok(!revision.includes("made in place"), revision);
      assert.ok(!revision.includes(`${A} (made at the end of cycle 2)`));
      // S26: A and W, pending at the review's end, are named as to be corrected.
      assert.ok(revision.includes(`The accepted corrections ${A} (first accepted in cycle 3), ${W} (first accepted in cycle 3) are to be made in this revision.`), revision);
    } else assertKeptMade(revision, A);
  });
}

// Issue #269, S21 (W2-R1-S12-1): the identical-content check ignores the observations taken after a batch.
test("(17) S21: an edit made in place and undone by a second batch: cycle 5's line names the start observation", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1", B = "W1-R3-1-1", Z = "W1-R5-1-1";
  const undoEdit = () => {
    const file = path.join(ref.project, "a.txt");
    fs.writeFileSync(file, read(ref.project, "a.txt").replace(/trivial edit\n$/, ""));
    execFileSync("git", ["-C", ref.project, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "undo the trivial edit"]);
  };
  const { probe, code } = runProgram({
    config: { ...config, maxRounds: 10 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a line added", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
      response(disposition(B, "trivial")),
      { output: { corrections: [{ id: B, outcome: { kind: "trivial", change: "the line removed", commit: "def5678" } }] }, onCall: undoEdit },
      response(disposition(Z, "trivial", "rejected")),
    ],
    reviews: reviews(10),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), { issues: [scoped(B, "trivial")] }, empty(), { issues: [scoped(Z, "trivial")] }, empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 2);
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.identicalContentLine("changes.diff", 5, prompts.observedAfter(0, false)).trim()), conversation.slice(-4000));
});

// Issue #269, S22 (W2-R1-S13-1): a later cycle in a new thread carries the clause allowing a correction made in place to be raised again.
test("(18) S22: cycle 3 starts new threads after cycle 2's turns pass the input limit, and each part's prompt carries the reraise clause once (role names)", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    config: { ...config, reviewTurnInputLimit: 1000 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
    ],
    reviews: [empty(), empty(), { issues: [], inputTokens: 2000 }, ...reviews(4)],
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, { issues: [], inputTokens: 2000 }, empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const conversation = read(probe.dir, "conversation.md");
  for (const part of [{ _tag: "Whole" } as const, { _tag: "Stage", number: 1, title: "t", steps: [{ id: "S1", label: "", text: "", record: null }] } as const])
    assert.ok(conversation.includes(prompts.threadRestartLine("Work review 1", 3, 2000, 1000, "codex", part)), conversation.slice(-3000));
  const count = (text: string): number => text.split(prompts.MADE_IN_PLACE_RERAISE).length - 1;
  const cycles = codeReviewPrompts(probe);
  assert.equal(cycles.length, 3);
  assert.ok(cycles[2]!.includes("Its earlier rounds were held in another conversation"), "cycle 3 is a new thread");
  assert.equal(count(cycles[2]!), 1, "the whole-work prompt of cycle 3");
  assert.equal(count(probe.reviewer.partPrompts[2]!), 1, "the step part's prompt of cycle 3");
});

// W5-R2-S34-1, W5-R3-S27-1: a revision that keeps A named as made tells the planner not to make it again, and names A
// in no sentence of the corrections to be made in this revision.
const assertKeptMade = (revision: string, A: string): void => {
  assert.ok(revision.includes(`${A} (made at the end of cycle 2)`), revision);
  assert.ok(revision.includes("do not make them again"), revision);
  assert.ok(!revision.includes(`${A} (first accepted in cycle`), revision);
  const pending = /The accepted corrections ([^.]*?) are to be made in this revision\./.exec(revision);
  if (pending !== null) assert.ok(!pending[1]!.includes(A), revision);
};

// Issue #269, S27 (W3-R1-1): a user decision for Codex's position on a correction made in place makes it pending again
// as work, so the revision makes it; an answer for Claude Code's position keeps it named as made.
for (const codex of [true, false]) {
  test(`(19${codex ? "a" : "b"}) S27: A trivial made at cycle 2's end, raised again and rejected until its dispute opens, answered for ${codex ? "Codex's" : "Claude Code's"} position`, async () => {
    const ref: { project: string } = { project: "" };
    const A = "W1-R1-1-1", W = "W1-R3-1-1";
    const reject = response(disposition(A, "trivial", "rejected"));
    const { probe, code } = runProgram({
      steps: [
        { output: noQuestions, plan: "v1" },
        response(disposition(A, "trivial")),
        { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
        response(disposition(A, "trivial", "rejected"), disposition(W, "work")),
        reject,
        reject,
        reject,
        { output: noQuestions },
      ],
      reviews: reviews(14),
      partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), { issues: [scoped(A, "trivial"), scoped(W, "work")] }, { issues: [scoped(A, "trivial")] }, { issues: [scoped(A, "trivial")] }, empty(), empty(), empty()] },
      answers: [{ beside: codex ? "1" : "2" }],
    });
    ref.project = probe.project;
    assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
    const revision = revisionPrompt(probe);
    assert.ok(revision !== undefined, read(probe.dir, "conversation.md").slice(-3000));
    if (codex) {
      assert.ok(!revision.includes(`${A} (made at the end of cycle 2)`), revision);
      assert.ok(revision.includes(`${A} (first accepted in cycle`) && revision.includes("are to be made in this revision"), revision);
      assert.ok(read(probe.dir, "user-decisions.md").includes(prompts.REVIEWER_POSITION), read(probe.dir, "user-decisions.md"));
    } else assertKeptMade(revision, A);
  });
}

// Issue #269, S33 (W4-R2-1): a collecting code review that leaves on a decision collects that round's accepted
// corrections first, so a correction made in place and accepted again is planned, not named as made.
test("(20) S33: A trivial made at cycle 2's end, accepted again in cycle 3 by a response whose own question the developer answers: the revision makes A", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1";
  const asking: PlanningStep = { output: respond([], { dispositions: [disposition(A, "trivial")], questions_for_user: [questionOf({ context: "c", question: "Which way should the edit go?", terms: [], options: [] })] }) };
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
      asking,
      { output: noQuestions },
    ],
    reviews: reviews(10),
    partReviews: { "stage-1": [{ issues: [scoped(A, "trivial")] }, empty(), { issues: [scoped(A, "trivial")] }, empty(), empty(), empty()] },
    answers: ["the other way"],
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const revision = revisionPrompt(probe);
  assert.ok(revision !== undefined, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(!revision.includes(`${A} (made at the end of cycle 2)`), revision);
  assert.ok(revision.includes(`The accepted corrections ${A} (first accepted in cycle 3) are to be made in this revision.`), revision);
});

// Issue #269, S34 (W3-R1-1, code review 4): an answer for Codex's position on a correction made in place, taken after
// the code review's loop (one its revising finishing boundary deferred, or one given after it left for planning), ends
// the correction's exemption in the revision cause; an answer for Claude Code's position keeps it.
type Timing = "afterLoop" | "finishingBoundary";
type IdForm = "own" | "newId";
type Batch = "CorrectInPlace" | "AmendRecords";
const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
};
const s34 = async (timing: Timing, form: IdForm, batch: Batch, codex: boolean) => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1", W = "W1-R3-1-1", N = "W1-R4-1-1";
  const scope: S.CorrectionScope = batch === "CorrectInPlace" ? "trivial" : "records";
  const inPlace: PlanningStep = batch === "CorrectInPlace"
    ? { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) }
    : { output: { amendments: [{ id: A, text: "the report omitted it" }] } };
  const dup = (): never => ({ id: N, action: "rejected", rationale: `it repeats ${A}`, duplicate_of: A, reverses: "", [S.CORRECTION_SCOPE_FIELD]: scope }) as never;
  const reject = form === "own" ? response(disposition(A, scope, "rejected")) : response(dup());
  const raised = form === "own" ? A : N;
  // Cycles 1 to 3 alike: A accepted, made in place at cycle 2's end, raised again with W in cycle 3; then the disputed id
  // raised and rejected (with its investigation) until its dispute opens, and an empty cycle that leaves with revise.
  const disputed = 3;
  const parts = [{ issues: [scoped(A, scope)] }, empty(), { issues: [scoped(A, scope), scoped(W, "work")] }, ...Array.from({ length: disputed }, () => ({ issues: [scoped(raised, scope)] }))];
  const taken = deferred();
  const asked = deferred();
  const peeks: (readonly string[])[] = [];
  const opened: OpenDispute[] = [];
  const finalCycle = parts.length + 1;
  const reviewsOf: ReviewStep[] = reviews(16);
  if (timing === "finishingBoundary") reviewsOf[finalCycle] = { issues: [], gate: () => taken.promise };
  // Issue #273: after a batch of records alone, cycle 3 calls the whole-work request alone, which raises its issues.
  if (batch === "AmendRecords") reviewsOf[3] = parts[2]!;
  const stepParts: ReviewStep[] = [...parts.filter((_, k) => batch !== "AmendRecords" || k !== 2), { issues: [], ...(timing === "finishingBoundary" ? { onCall: () => asked.resolve() } : {}) }, empty(), empty(), empty()];
  const { probe, code } = runProgram({
    config: { ...config, maxRounds: 12 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, scope)),
      inPlace,
      response(disposition(A, scope, "rejected"), disposition(W, "work")),
      ...Array.from({ length: 2 * disputed }, () => reject),
      { output: noQuestions },
    ],
    reviews: reviewsOf,
    partReviews: { "stage-1": stepParts },
    answers: [{ beside: codex ? "1" : "2", when: () => asked.promise }],
    openQuestions: (q) => ({
      ...q,
      opened: (d) => Effect.sync(() => opened.push(d)).pipe(Effect.andThen(q.opened(d))),
      answered: (key, text) => q.answered(key, text).pipe(Effect.tap(() => Effect.sync(() => taken.resolve()))),
      peek: (keys) => q.peek(keys).pipe(Effect.tap((a) => Effect.sync(() => peeks.push(a.map((x) => x.dispute.key))))),
    }),
    wrapUi: (ui) =>
      new Proxy(ui, {
        get(target, prop) {
          if (prop === "say" && timing === "afterLoop")
            return (text: string) => (text.includes("Planning 2") && text.includes("revises the plan") ? Effect.sync(() => asked.resolve()).pipe(Effect.andThen(Effect.promise(() => taken.promise)), Effect.andThen(target.say(text))) : target.say(text));
          const value = Reflect.get(target, prop);
          return typeof value === "function" ? value.bind(target) : value;
        },
      }),
  });
  ref.project = probe.project;
  const conversation = () => read(probe.dir, "conversation.md");
  assert.equal(await code, 0, conversation().slice(-4000));
  const dispute = opened.find((d) => d.id === raised);
  assert.ok(dispute !== undefined, `a dispute on ${raised} opened: ${JSON.stringify(opened.map((d) => d.id))}`);
  assert.deepEqual(dispute.targets, form === "own" ? [A] : [N, A]);
  if (timing === "finishingBoundary") assert.ok(peeks.some((keys) => keys.includes(dispute.key)), "the finishing boundary read the answer");
  // W1-R1-S34-5: the answer was taken after the loop. The dispute's decision record, the text an in-loop RecordDecision
  // and recordTaken both write through store.appendDecision (renderDecision of the dispute's subject), occurs nowhere
  // before the code review's leave line and exactly once after it; the dispute's answered line occurs exactly once, after
  // the leave line too. Each opening is derived from its renderer, cut where the answer's text would begin.
  const text = conversation();
  const leaveAt = text.indexOf("Interloq returns to planning to carry");
  assert.ok(leaveAt >= 0, text.slice(-4000));
  const cut = "\u0000";
  const openingOf = (rendered: string): string => rendered.slice(0, rendered.indexOf(cut));
  const recordOpening = openingOf(renderDecision({ subject: dispute.recordSubject, id: dispute.id, decision: cut, phase: dispute.phase, round: dispute.round }).conversation);
  const answeredOpening = openingOf(prompts.disputeAnsweredLine(dispute.heading, cut));
  const at = (opening: string): number[] => [...text.matchAll(new RegExp(opening.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))].map((m) => m.index);
  const records = at(recordOpening);
  assert.ok(records.length === 1 && records[0]! > leaveAt, `the decision record ${JSON.stringify(recordOpening)} at ${JSON.stringify(records)}, leave at ${leaveAt}: ${text.slice(-4000)}`);
  const answered = at(answeredOpening);
  assert.ok(answered.length === 1 && answered[0]! > leaveAt, `the answered line at ${JSON.stringify(answered)}, leave at ${leaveAt}: ${text.slice(-4000)}`);
  const revision = revisionPrompt(probe);
  assert.ok(revision !== undefined, text.slice(-4000));
  return { probe, revision, A, text };
};

for (const timing of ["afterLoop", "finishingBoundary"] as const)
  for (const form of ["own", "newId"] as const)
    for (const batch of ["CorrectInPlace", "AmendRecords"] as const)
      test(`(21) S34: ${timing}, ${form}, ${batch}: an answer for Codex's position ends A's exemption in the revision`, async () => {
        const { probe, revision, A } = await s34(timing, form, batch, true);
        assert.ok(read(probe.dir, "user-decisions.md").includes(prompts.REVIEWER_POSITION), read(probe.dir, "user-decisions.md"));
        assert.ok(!revision.includes(`${A} (made at the end of cycle 2)`), revision);
        assert.ok(new RegExp(`${A} \\(first accepted in cycle \\d+\\)[^.]* are to be made in this revision`).test(revision), revision);
      });

test("(21) S34: afterLoop, own, CorrectInPlace: an answer for Claude Code's position keeps A named as made", async () => {
  const { revision, A } = await s34("afterLoop", "own", "CorrectInPlace", false);
  assertKeptMade(revision, A);
});

// W2-R3-1 of work review 2 of the run of 2 Dec 2026 of issue #267: the refresh after a batch builds a tree, which a
// colon-prefixed ignorePaths entry aborted through check-ignore; case (2)'s script with such an entry.
test("W2-R3-1: a batch made in place is reviewed with colon-prefixed ignorePaths", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-1-1", B = "W1-R1-1-2", C = "W1-R1-1-3";
  const { probe, code } = runProgram({
    config: { ...config, ignorePaths: [":(glob)foo"] },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(B, "check"), disposition(C, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "the report omitted it" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "12 passed" } }, { id: C, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
    ],
    reviews: reviews(4),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records"), scoped(B, "check"), scoped(C, "trivial")] }, empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1, "one in-place call");
  assert.ok(read(probe.dir, "work-review-1/changes.diff").includes("trivial edit"), "the change record was rewritten after the batch");
});

// Work review 2 of the run of 20 Dec 2026 of issue #267 (W2-R2-1): a batch is announced as scheduled before its call,
// its outcome after it, and the page's rail line and conversation.md claim no correction made or reviewed before that
// happened. Each case folds the run's notified events through the page's decoder and reducer, the run's Ended appended
// as the run manager publishes it.
const railLinesOf = (probe: ReturnType<typeof runProgram>["probe"], ending: ConcludedEnding): readonly string[] => {
  const started = { _tag: "Started", task: "t", project: "/p", location: "/p", mode: "implementation", item: { id: "1", title: "t" } };
  const events = [{ time: T267, event: started }, ...probe.ui.notified.map((event) => ({ time: T267, event: { _tag: "Notified", event } })), { time: T267, event: endedEvent(ending) }];
  const decoded = decodeServer(JSON.stringify({ type: "replay", runs: [{ id: 1, events }], ui: [] }));
  assert.ok(Result.isSuccess(decoded), Result.isFailure(decoded) ? String(decoded.failure) : "");
  assert.ok(decoded.success.type === "replay");
  const run = decoded.success.runs[0]!.events.reduce(foldEvent, emptyRun(1));
  return run.timeline.flatMap((e) => e.groups).flatMap((g) => g.batches).map((b) => prompts.batchRailLine(b));
};
const T267 = "2026-12-21T00:00:00.000Z";
const NOT_COMPLETED = "Corrections in place after cycle 2 were not completed.";
/** The lines of conversation.md after the scheduled batch line, which must claim nothing made or reviewed. */
const afterScheduled = (conversation: string): string => conversation.slice(conversation.lastIndexOf("Interloq asks the implementer to"));
const CLAIMS = ["made in place after cycle", "reviewed by cycle", "cycle 3 reviews", "were made", "was made"];

test("W2-R2-1 (i) a correction reported not made: batchMadeLine names it left for planning, no line claims it made or reviewed, and the run re-plans it", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [{ id: A, outcome: { kind: "notMade", reason: "the command needs a server" } }] } }, { output: noQuestions }],
    reviews: reviews(6),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const conversation = read(probe.dir, "conversation.md");
  assert.ok(conversation.includes(prompts.batchMadeLine("Work review 1", { round: 2, made: [], notMade: [A] })), conversation.slice(-3000));
  for (const claim of ["reviewed by cycle", "cycle 3 reviews", "already made in place and reviewed"]) assert.ok(!conversation.includes(claim), claim);
  assert.ok(exists(probe.dir, "planning-2"));
  assert.deepEqual(railLinesOf(probe, COMPLETED), ["No correction could be made in place after cycle 2; 1 was left for planning."]);
});

test("W2-R2-1 (ii) the in-place call refused twice: no line after the scheduled one claims the batch made, and the rail says not completed", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] } }, { output: { corrections: [] } }],
    reviews: reviews(3),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty()] },
  });
  assert.equal(await code, 1);
  const after = afterScheduled(read(probe.dir, "conversation.md"));
  for (const claim of CLAIMS) assert.ok(!after.includes(claim), `${claim}: ${after.slice(0, 2000)}`);
  assert.deepEqual(railLinesOf(probe, HALTED), [NOT_COMPLETED]);
});

test("W2-R2-1 (iii) a batch reviewed by the next cycle: the rail says reviewed by cycle 3", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "12 passed" } }] } }],
    reviews: reviews(4),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.deepEqual(railLinesOf(probe, COMPLETED), ["1 correction made in place after cycle 2; reviewed by cycle 3."]);
});

/**
 * A wait bounded by `ms` (S120, W3-R1-22-1, W3-R2-22-1): its timer is cleared as soon as either side settles, so a wait
 * that succeeds leaves no timer holding the process open, and `stop` rejects it at once.
 */
const bounded = <A>(promise: Promise<A>, ms: number, what: string, stop: AbortSignal): Promise<A> =>
  new Promise<A>((resolve, reject) => {
    let settled = false;
    const end = (settle: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop.removeEventListener("abort", onAbort);
      settle();
    };
    const onAbort = (): void => end(() => reject(new Error(`stopped before ${what}`)));
    const timer = setTimeout(() => end(() => reject(new Error(`timed out after ${ms} ms: ${what}`))), ms);
    if (stop.aborted) { onAbort(); return; }
    stop.addEventListener("abort", onAbort, { once: true });
    promise.then((a) => end(() => resolve(a)), (e: unknown) => end(() => reject(e)));
  });

test("W2-R2-1 (iv) the in-place call interrupted: the run ends 130, no line after the scheduled one claims the batch made, and the rail says not completed", async () => {
  const A = "W1-R1-1-1";
  let entered: () => void = () => {};
  const reached = new Promise<void>((r) => (entered = r));
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  const { wiring, probe } = testWiring(tempRepo(), {
    tracker: fakeTrackerOf([scriptedItem]),
    config,
    suite: [passed, passed],
    execs: [report, finished],
    execScripts: [{ reports: [["S1", "started"], ["S1", "done"]] }, {}],
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] }, gate: () => (entered(), held) }],
    reviews: reviews(3),
    partReviews: { "stage-1": [{ issues: [scoped(A, "check")] }, empty()] },
  });
  const fiber = Effect.runFork(Effect.scoped(program(scriptedStart(probe.project, "implementation"), wiring)));
  const stop = new AbortController();
  try {
    await bounded(reached, 60_000, "the in-place call", stop.signal);
    await bounded(Effect.runPromise(Fiber.interrupt(fiber)), 10_000, "the first interruption of the run", stop.signal);
    assert.equal(exitCodeOf(await bounded(Effect.runPromise(Fiber.await(fiber)), 10_000, "the run's fiber to end", stop.signal)), 130);
  } finally {
    release();
    try {
      await bounded(Effect.runPromise(Fiber.interrupt(fiber)), 10_000, "the second interruption of the run", stop.signal);
      await bounded(Effect.runPromise(Fiber.await(fiber)), 60_000, "the run's end", stop.signal);
    } finally {
      stop.abort();
    }
  }
  const after = afterScheduled(read(probe.dir, "conversation.md"));
  for (const claim of CLAIMS) assert.ok(!after.includes(claim), `${claim}: ${after.slice(0, 2000)}`);
  assert.deepEqual(railLinesOf(probe, INTERRUPTED), [NOT_COMPLETED]);
});

test("W2-R2-1 (v) a records-only batch whose amendment is refused twice: no line after the scheduled one claims it made, and the rail says not completed", async () => {
  const A = "W1-R1-1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "records")), { output: { amendments: [] } }, { output: { amendments: [] } }],
    reviews: reviews(3),
    partReviews: { "stage-1": [{ issues: [scoped(A, "records")] }, empty()] },
  });
  assert.equal(await code, 1);
  const after = afterScheduled(read(probe.dir, "conversation.md"));
  for (const claim of CLAIMS) assert.ok(!after.includes(claim), `${claim}: ${after.slice(0, 2000)}`);
  assert.deepEqual(railLinesOf(probe, HALTED), [NOT_COMPLETED]);
});
