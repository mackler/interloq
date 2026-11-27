// Issue #269: a code review whose accepted corrections are all records, checks to run or trivial edits makes them in
// place, in its own session, and reviews them in its next cycle; any correction stated `work` sends the run back to
// planning with every accepted correction. Each scenario runs through `program` over the scripted wiring.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { test } from "node:test";
import { Effect } from "effect";
import { program } from "../src/program.ts";
import * as prompts from "../src/prompts.ts";
import * as S from "../src/schema.ts";
import type { SuiteResult } from "../src/suite.ts";
import { fakeTrackerOf, finished, issue, respond, scriptedItem, scriptedStart, type PlanningStep, type TestOptions, tempRepo, testWiring } from "./helpers.ts";

const noQuestions = { questions_for_user: [] };
const passed: SuiteResult = { _tag: "Passed", output: "all passed\n", ms: 1 };
const config = { suiteCommand: "script/test --all", endToEndCommand: "script/e2e --all" };
const read = (dir: string, name: string): string => fs.readFileSync(path.join(dir, name), "utf8");
const exists = (dir: string, name: string): boolean => fs.existsSync(path.join(dir, name));
const report: S.ExecOutcome = { ...finished, summary: "the rail is labeled" };
const scoped = (id: string, scope: S.CorrectionScope) => ({ ...issue(id), severity: "minor" as const, location: "S1", [S.CORRECTION_SCOPE_FIELD]: scope });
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
const amendmentAsked = (probe: ReturnType<typeof runProgram>["probe"]): boolean => [...probe.planner.history.values()].flat().some((p) => p.includes("by an amendment of that report"));
/** A commit of a.txt in the project, as the in-place call's trivial edit makes it. */
const commitEdit = (project: () => string) => () => {
  fs.appendFileSync(path.join(project(), "a.txt"), "trivial edit\n");
  execFileSync("git", ["-C", project(), "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qam", "trivial edit"]);
};
/** The whole-work prompts of code review 1, cycle by cycle: every whole-work prompt after the plan review's. */
const codeReviewPrompts = (probe: ReturnType<typeof runProgram>["probe"]): readonly string[] => probe.reviewer.prompts.slice(1);

test("(1) code review 4 of the run of issue #261, replayed: one work correction and six records go to planning phase 2 together", async () => {
  const ids = ["W1-R1-S1-1", "W1-R1-S1-2", "W1-R1-S1-3", "W1-R1-S1-4", "W1-R1-S1-5", "W1-R1-S1-6", "W1-R1-S1-7"];
  const scopes: S.CorrectionScope[] = ["work", "records", "records", "records", "records", "records", "records"];
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(...ids.map((id, k) => disposition(id, scopes[k]!))), { output: noQuestions }],
    reviews: reviews(5),
    partReviews: { "step-S1": [{ issues: ids.map((id, k) => scoped(id, scopes[k]!)) }, empty(), empty()] },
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
  const A = "W1-R1-S1-1", B = "W1-R1-S1-2", C = "W1-R1-S1-3";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(B, "check"), disposition(C, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "the report omitted it" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "12 passed" } }, { id: C, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
    ],
    reviews: reviews(4),
    partReviews: { "step-S1": [{ issues: [scoped(A, "records"), scoped(B, "check"), scoped(C, "trivial")] }, empty(), empty()] },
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
  const A = "W1-R1-S1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: false, result: "1 failed" } }] } },
      response(disposition("W1-R3-S1-1", "work")),
      { output: noQuestions },
    ],
    reviews: reviews(7),
    partReviews: { "step-S1": [{ issues: [scoped(A, "check")] }, empty(), { issues: [scoped("W1-R3-S1-1", "work")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(4) the agents disagree on a kind (Codex trivial, Claude Code check): work, planning phase 2, no in-place call", async () => {
  const A = "W1-R1-S1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: noQuestions }],
    reviews: reviews(5),
    partReviews: { "step-S1": [{ issues: [scoped(A, "trivial")] }, empty(), empty()] },
  });
  assert.equal(await code, 0);
  assert.equal(inPlaceCalls(probe), 0);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(5) a correction reported not made: the next end leaves for planning", async () => {
  const A = "W1-R1-S1-1";
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [{ id: A, outcome: { kind: "notMade", reason: "the command needs a server" } }] } }, { output: noQuestions }],
    reviews: reviews(6),
    partReviews: { "step-S1": [{ issues: [scoped(A, "check")] }, empty(), empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"));
});

test("(6) the in-place reply's validation: a missing id is repaired; a second failure halts with exit 1", async () => {
  const A = "W1-R1-S1-1";
  const ok = { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } };
  const repaired = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] } }, ok],
    reviews: reviews(4),
    partReviews: { "step-S1": [{ issues: [scoped(A, "check")] }, empty(), empty()] },
  });
  assert.equal(await repaired.code, 0);
  assert.ok(exists(repaired.probe.dir, "work-review-1/in-place-2.json"));
  const halted = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "check")), { output: { corrections: [] } }, { output: { corrections: [] } }],
    reviews: reviews(3),
    partReviews: { "step-S1": [{ issues: [scoped(A, "check")] }, empty()] },
  });
  assert.equal(await halted.code, 1);
  assert.ok(read(halted.probe.dir, "conversation.md").includes(prompts.inPlaceCorrectionInvalidText([{ kind: "missing", id: A }])));
});

test("(7) a mixed batch at cycle 2 and a records-only one at cycle 4: both in the report's amendments, each note in the cycle after it alone, each thread kept", async () => {
  const A = "W1-R1-S1-1", B = "W1-R1-S1-2", C = "W1-R3-S1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records"), disposition(B, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "first" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
      response(disposition(C, "records")),
      { output: { amendments: [{ id: C, text: "second" }] } },
    ],
    reviews: reviews(6),
    partReviews: { "step-S1": [{ issues: [scoped(A, "records"), scoped(B, "check")] }, empty(), { issues: [scoped(C, "records")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.ok(!exists(probe.dir, "planning-2"));
  assert.deepEqual(JSON.parse(read(probe.dir, "execution-1/report-amendment.json")).amendments, [{ id: A, round: 1, text: "first" }, { id: C, round: 3, text: "second" }]);
  assert.ok(exists(probe.dir, "work-review-1/in-place-2.json") && exists(probe.dir, "work-review-1/in-place-4.json"));
  const cycles = codeReviewPrompts(probe);
  assert.equal(cycles.length, 5);
  const notes = cycles.map((p) => [p.includes("in-place-2.json"), p.includes("in-place-4.json")]);
  assert.deepEqual(notes, [[false, false], [false, false], [true, false], [false, false], [false, true]]);
  // S13: from the cycle after a batch, every cycle names the corrections made in place and not pending again.
  const first = prompts.madeInPlaceExemption([{ id: A, round: 2 }, { id: B, round: 2 }]);
  const both = prompts.madeInPlaceExemption([{ id: A, round: 2 }, { id: B, round: 2 }, { id: C, round: 4 }]);
  assert.ok(!cycles[0]!.includes(first) && !cycles[1]!.includes(first), "cycles 1 and 2 carry no note");
  assert.ok(cycles[2]!.includes(first) && cycles[3]!.includes(first), "cycles 3 and 4 name the first batch's ids");
  assert.ok(cycles[4]!.includes(both), "cycle 5 names both batches' ids");
  assert.equal(probe.reviewer.partPrompts.length, 5);
  assert.equal(new Set(probe.reviewer.callPhases.slice(1)).size, 1, "the whole-work part keeps one thread across the batches");
  assert.equal(probe.reviewer.phases, 3, "one thread each: the plan review, the whole work and the step");
});

test("(8) a delayed batch: records accepted in cycle 1 and a check in cycle 2, made at cycle 3's end, reach cycle 4 alone", async () => {
  const A = "W1-R1-S1-1", B = "W1-R2-S1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records")),
      response(disposition(B, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "records", text: "t" } }, { id: B, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
    ],
    reviews: reviews(5),
    partReviews: { "step-S1": [{ issues: [scoped(A, "records")] }, { issues: [scoped(B, "check")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const batch = JSON.parse(read(probe.dir, "work-review-1/in-place-3.json"));
  assert.deepEqual(batch.corrections.map((c: { id: string; round: number }) => [c.id, c.round]), [[A, 1], [B, 2]]);
  assert.deepEqual(codeReviewPrompts(probe).map((p) => p.includes("in-place-3.json")), [false, false, false, true]);
});

for (const [label, file] of [["the previous batch's record", "work-review-1/in-place-2.json"], ["the report's amendments", "execution-1/report-amendment.json"]] as const) {
  test(`(9) the records guard: an in-place call that edits ${label} halts with RecordsChanged`, async () => {
    const A = "W1-R1-S1-1", D = "W1-R1-S1-2", B = "W1-R3-S1-1";
    const { probe, code } = runProgram({
      steps: [
        { output: noQuestions, plan: "v1" },
        response(disposition(A, "records"), disposition(D, "check")),
        { output: { corrections: [{ id: A, outcome: { kind: "records", text: "t" } }, { id: D, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
        response(disposition(B, "trivial")),
        { output: { corrections: [{ id: B, outcome: { kind: "trivial", change: "c", commit: "abc" } }] }, editRecord: { file, content: "{}" } },
      ],
      reviews: reviews(5),
      partReviews: { "step-S1": [{ issues: [scoped(A, "records"), scoped(D, "check")] }, empty(), { issues: [scoped(B, "trivial")] }, empty()] },
    });
    assert.equal(await code, 1);
    const conversation = read(probe.dir, "conversation.md");
    assert.match(conversation, /Halted \(exit code 1\)/);
    assert.ok(conversation.slice(conversation.lastIndexOf("Halted")).includes(path.basename(file)), conversation.slice(-1500));
    assert.equal(inPlaceCalls(probe), 2);
  });
}

test("(10) S11: records amended at cycle 2's end, then raised again as trivial in cycle 3: work, planning phase 2, no in-place call", async () => {
  const A = "W1-R1-S1-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "records")),
      { output: { amendments: [{ id: A, text: "the report omitted it" }] } },
      response(disposition(A, "trivial")),
      { output: noQuestions },
    ],
    reviews: reviews(8),
    partReviews: { "step-S1": [{ issues: [scoped(A, "records")] }, empty(), { issues: [scoped(A, "trivial")] }, empty(), empty(), empty()] },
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
  const A = "W1-R1-S1-1";
  const { probe, code } = runProgram({
    config: { ...config, maxRounds: 2 },
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "trivial")),
      { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }] }, onCall: commitEdit(() => ref.project) },
      { output: noQuestions },
    ],
    reviews: reviews(8),
    partReviews: { "step-S1": [{ issues: [scoped(A, "trivial")] }, empty(), empty(), empty()] },
  });
  ref.project = probe.project;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(read(probe.dir, "conversation.md").includes(prompts.collectedLimitLine("Work review 1", 2)), "the loop left at its limit");
  assert.ok(read(probe.dir, "work-review-1/changes.diff").includes("trivial edit"), "the saved change record holds the edit");
  assert.ok(shownDiffs(probe).at(-1)?.includes("trivial edit"), "the last diff shown holds the edit");
});

test("(12) S12: a trivial edit made in place while the idle question is answered: the boundary leaves, and the change record holds the edit", async () => {
  const ref: { project: string; probe: ReturnType<typeof runProgram>["probe"] | null } = { project: "", probe: null };
  const A = "W1-R1-S1-1", Z = "W1-R2-S1-1";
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
    partReviews: { "step-S1": [{ issues: [scoped(A, "trivial")] }, { issues: [scoped(Z, "trivial")] }, empty(), empty(), empty()] },
    answers: [{ beside: "1", when: () => inPlace }],
  });
  ref.project = probe.project;
  ref.probe = probe;
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  assert.equal(inPlaceCalls(probe), 1);
  assert.ok(exists(probe.dir, "planning-2"), "the boundary after the batch leaves for planning");
  assert.ok(read(probe.dir, "work-review-1/changes.diff").includes("trivial edit"), "the saved change record holds the edit");
  assert.ok(shownDiffs(probe).some((d) => d.includes("trivial edit")), "a diff shown holds the edit");
});

test("(13) S13: corrections made in place and raised again are pending, not exempt, until their next batch is made", async () => {
  const ref: { project: string } = { project: "" };
  const A = "W1-R1-S1-1", B = "W1-R1-S1-2";
  const batch = { output: { corrections: [{ id: A, outcome: { kind: "trivial", change: "a typo", commit: "abc1234" } }, { id: B, outcome: { kind: "records", text: "the report omitted it" } }] }, onCall: commitEdit(() => ref.project) };
  const { probe, code } = runProgram({
    steps: [{ output: noQuestions, plan: "v1" }, response(disposition(A, "trivial"), disposition(B, "records")), batch, response(disposition(A, "trivial"), disposition(B, "records")), batch],
    reviews: reviews(8),
    partReviews: { "step-S1": [{ issues: [scoped(A, "trivial"), scoped(B, "records")] }, empty(), { issues: [scoped(A, "trivial"), scoped(B, "records")] }, empty(), empty(), empty()] },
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
  assert.ok(names(cycles[4]!, 4) && !cycles[4]!.includes("(made at the end of cycle 2)"), "cycle 5 names both with cycle 4");
});

test("(14) S14: after a batch, a step part's schema, validation and collision repair turns each carry the cycle's note once", async () => {
  const A = "W1-R1-S1-1", X = "W1-R3-S1-1", W = "W1-R3-1";
  const { probe, code } = runProgram({
    steps: [
      { output: noQuestions, plan: "v1" },
      response(disposition(A, "check")),
      { output: { corrections: [{ id: A, outcome: { kind: "check", command: "npm run test:unit", passed: true, result: "ok" } }] } },
      response(disposition(W, "work", "rejected")),
    ],
    reviews: [empty(), empty(), empty(), { issues: [scoped(W, "work")] }, empty(), empty()],
    partReviews: { "step-S1": [{ issues: [scoped(A, "check")] }, empty(), { issues: [], raw: "not json" }, { issues: [scoped(X, "work"), scoped(X, "work")] }, { issues: [scoped(W, "work")] }, empty(), empty()] },
  });
  assert.equal(await code, 0, read(probe.dir, "conversation.md").slice(-3000));
  const note = prompts.madeInPlaceExemption([{ id: A, round: 2 }]);
  const count = (text: string) => text.split(note).length - 1;
  const cycle3 = probe.reviewer.partPrompts.slice(2, 6);
  assert.equal(cycle3.length, 4, "the review and its three repair turns");
  assert.deepEqual(cycle3.map(count), [1, 1, 1, 1], "the note once in each turn of the cycle");
});
